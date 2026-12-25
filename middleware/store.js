var { createClient } = require("@libsql/client");
var travelFrom = require("./location");
var countries = require("./countries");
var states = require("./states");

// Create Turso client - connection is managed internally
var client = null;

function getClient() {
    if (!client) {
        var url = process.env.TURSO_DATABASE_URL || process.env.DATABASE_URL;
        var authToken = process.env.TURSO_AUTH_TOKEN;

        if (!url) {
            // Default to local SQLite file for development
            url = "file:./data/diffcalc.db";
        }

        client = createClient({
            url: url,
            authToken: authToken
        });
    }
    return client;
}

// Databases created before the events table existed have a submissions table
// with `type TEXT NOT NULL` and UNIQUE(hash, type, key): type 'dates' rows are
// attendee records, type 'config' rows are event settings. CREATE TABLE IF NOT
// EXISTS never changes an existing table, so on those databases every insert
// failed with "NOT NULL constraint failed: submissions.type". Rebuild the
// table in the current shape, move the old settings into events (without
// overwriting newer ones), and keep the old table as submissions_legacy.
async function migrateLegacySubmissions(db) {
    var columns = await db.execute("PRAGMA table_info(submissions)");
    var hasType = columns.rows.some(function(row) { return row.name === 'type'; });
    if (!hasType) {
        return;
    }

    console.log("Migrating legacy submissions table (dropping the type column)");
    await db.batch([
        `INSERT OR IGNORE INTO events (hash, title, message)
         SELECT hash, json_extract(value, '$.title'), json_extract(value, '$.message')
         FROM submissions
         WHERE type = 'config' AND json_valid(value)`,
        "ALTER TABLE submissions RENAME TO submissions_legacy",
        // The index name moved with the renamed table; free it for the new one.
        "DROP INDEX IF EXISTS idx_submissions_hash",
        `CREATE TABLE submissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            hash TEXT NOT NULL,
            key TEXT NOT NULL,
            value TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(hash, key)
        )`,
        `INSERT OR IGNORE INTO submissions (id, hash, key, value, created_at)
         SELECT id, hash, key, value, created_at
         FROM submissions_legacy
         WHERE type = 'dates'
         ORDER BY id`
    ], "write");
}

// Initialize database schema
async function initializeDatabase() {
    var db = getClient();

    // Events table for configuration
    await db.execute(`
        CREATE TABLE IF NOT EXISTS events (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            hash TEXT NOT NULL UNIQUE,
            title TEXT,
            message TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            updated_at DATETIME DEFAULT CURRENT_TIMESTAMP
        )
    `);
    await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_events_hash ON events(hash)
    `);

    // Columns added after launch: migrate existing databases in place.
    var venueColumns = [
        'venue_label TEXT',
        'venue_address TEXT',
        'venue_lat REAL',
        'venue_lon REAL',
        'venue_country TEXT',
        'venue_state TEXT',
        // Attendee form fields: 'off' | 'optional' | 'required' (NULL = optional)
        'email_mode TEXT',
        'location_mode TEXT'
    ];
    for (var i = 0; i < venueColumns.length; i++) {
        try {
            await db.execute('ALTER TABLE events ADD COLUMN ' + venueColumns[i]);
        } catch (err) {
            if (!/duplicate column/i.test(String(err && err.message))) {
                throw err;
            }
        }
    }

    await migrateLegacySubmissions(db);

    // Submissions table for date entries
    await db.execute(`
        CREATE TABLE IF NOT EXISTS submissions (
            id INTEGER PRIMARY KEY AUTOINCREMENT,
            hash TEXT NOT NULL,
            key TEXT NOT NULL,
            value TEXT,
            created_at DATETIME DEFAULT CURRENT_TIMESTAMP,
            UNIQUE(hash, key)
        )
    `);
    await db.execute(`
        CREATE INDEX IF NOT EXISTS idx_submissions_hash ON submissions(hash)
    `);
}

// Initialize on module load. Every query waits for this so the first
// request after a deploy never races the venue column migration.
// If it fails (database down at startup), the next query tries again.
var initialized = null;

function ready() {
    if (!initialized) {
        initialized = initializeDatabase();
        initialized.catch(function(err) {
            console.error("Database initialization error: " + err);
            initialized = null;
        });
    }
    return initialized;
}

ready().catch(function() {}); // already logged

var FIELD_MODES = ['off', 'optional', 'required'];

// Anything unknown (including NULL on rows saved before these settings
// existed) means 'optional', which is how the form behaved before.
function fieldMode(value) {
    return FIELD_MODES.indexOf(value) === -1 ? 'optional' : value;
}

function rowToConfig(row) {
    // Venues saved before the country or state was stored (or with a name that
    // isn't on the list): read it off the address.
    var venueCountry = countries.find(row.venue_country) || travelFrom.countryFromAddress(row.venue_address);
    var venueState = states.find(venueCountry, row.venue_state) ||
        states.find(venueCountry, travelFrom.stateFromAddress(row.venue_address));
    return {
        title: row.title,
        message: row.message,
        venueLabel: row.venue_label || '',
        venueAddress: row.venue_address || '',
        venueLat: row.venue_lat == null ? null : Number(row.venue_lat),
        venueLon: row.venue_lon == null ? null : Number(row.venue_lon),
        venueCountry: venueCountry,
        venueState: venueState,
        emailMode: fieldMode(row.email_mode),
        locationMode: fieldMode(row.location_mode)
    };
}

// Every method resolves to its result, and rejects if the database fails (save
// resolves to the error instead). The callbacks are optional.
function finish(callback, result) {
    if (callback != null) callback(result);
    return result;
}

module.exports = {
    'fieldMode': fieldMode,

    // Event configuration methods
    // config: { title, message, emailMode?, locationMode?, venue? }. venue is
    // { label, address, country, state, lat, lon }. Leave an optional key undefined
    // to keep what is stored.
    'saveConfig': async function(hash, config, callback) {
        await ready();
        var db = getClient();

        // Column names come only from this fixed list, never from input.
        var fields = {
            title: config.title || '',
            message: config.message || ''
        };
        if (config.emailMode !== undefined) {
            fields.email_mode = fieldMode(config.emailMode);
        }
        if (config.locationMode !== undefined) {
            fields.location_mode = fieldMode(config.locationMode);
        }
        if (config.venue !== undefined) {
            var venue = config.venue || {};
            fields.venue_label = venue.label || null;
            fields.venue_address = venue.address || null;
            fields.venue_country = venue.country || null;
            fields.venue_state = venue.state || null;
            fields.venue_lat = venue.lat == null ? null : venue.lat;
            fields.venue_lon = venue.lon == null ? null : venue.lon;
        }

        var columns = Object.keys(fields);
        await db.execute({
            sql: 'INSERT INTO events (hash, ' + columns.join(', ') + ', updated_at) ' +
                 'VALUES (?, ' + columns.map(function() { return '?'; }).join(', ') + ', CURRENT_TIMESTAMP) ' +
                 'ON CONFLICT(hash) DO UPDATE SET ' +
                 columns.map(function(c) { return c + ' = excluded.' + c; }).join(', ') +
                 ', updated_at = CURRENT_TIMESTAMP',
            args: [hash].concat(columns.map(function(c) { return fields[c]; }))
        });

        if (callback != null) callback();
    },

    'getConfig': async function(hash, callback) {
        await ready();
        var db = getClient();

        var result = await db.execute({
            sql: `SELECT title, message, venue_label, venue_address, venue_lat, venue_lon,
                         venue_country, venue_state, email_mode, location_mode
                  FROM events WHERE hash = ?`,
            args: [hash]
        });

        return finish(callback, result.rows.length > 0 ? rowToConfig(result.rows[0]) : null);
    },

    // Submission methods
    'save': async function(hash, key, value, callback) {
        // Never reject: an unhandled rejection here used to crash the server.
        // Callers get the error as the result instead.
        try {
            await ready();
            var db = getClient();
            await db.execute({
                // Keeps the row's id, which edit links use.
                sql: `INSERT INTO submissions (hash, key, value) VALUES (?, ?, ?)
                      ON CONFLICT(hash, key) DO UPDATE SET value = excluded.value`,
                args: [hash, key, JSON.stringify(value)]
            });
        } catch (err) {
            console.error("Failed to save submission: " + (err && err.message));
            if (callback != null) callback(err);
            return err;
        }

        if (callback != null) callback(null);
        return null;
    },

    'getAll': async function(hash, callback) {
        await ready();
        var db = getClient();

        var result = await db.execute({
            sql: `SELECT key, value FROM submissions WHERE hash = ?`,
            args: [hash]
        });

        var results = {};
        result.rows.forEach(function(row) {
            results[row.key] = row.value;
        });

        return finish(callback, results);
    },

    // One event's records for the organiser, each { id, key, record }. The key
    // holds a name and clean date, so links use the id: addresses get logged.
    'list': async function(hash) {
        await ready();
        var result = await getClient().execute({
            sql: `SELECT id, key, value FROM submissions WHERE hash = ? ORDER BY id`,
            args: [hash]
        });
        return result.rows.map(function(row) {
            return { id: Number(row.id), key: row.key, record: JSON.parse(row.value) };
        });
    },

    // { id, key, record }, or null if this event has no such record.
    'getById': async function(hash, id) {
        if (!/^[1-9]\d{0,14}$/.test(id)) {
            return null;
        }
        await ready();
        var result = await getClient().execute({
            sql: `SELECT id, key, value FROM submissions WHERE hash = ? AND id = ?`,
            args: [hash, Number(id)]
        });
        var row = result.rows[0];
        return row ? { id: Number(row.id), key: row.key, record: JSON.parse(row.value) } : null;
    },

    'export': async function(hash, callback) {
        await ready();
        var db = getClient();
        var exportText = "";

        var result = await db.execute({
            sql: `SELECT value FROM submissions WHERE hash = ?`,
            args: [hash]
        });

        if (result.rows != null && result.rows.length > 0) {
            result.rows.forEach(function(row) {
                var keyObject = JSON.parse(row.value);
                if (keyObject.email != null && keyObject.email.length > 0) {
                    exportText += keyObject.email + "\r\n";
                }
            });
        }

        return finish(callback, exportText);
    },

    'get': async function(hash, key, callback) {
        await ready();
        var db = getClient();

        var result = await db.execute({
            sql: `SELECT value FROM submissions WHERE hash = ? AND key = ?`,
            args: [hash, key]
        });

        return finish(callback, result.rows.length > 0 ? JSON.parse(result.rows[0].value) : null);
    },

    'delete': async function(hash, key, callback) {
        await ready();
        var db = getClient();

        var result = await db.execute({
            sql: `DELETE FROM submissions WHERE hash = ? AND key = ?`,
            args: [hash, key]
        });

        return finish(callback, result.rowsAffected);
    }
};
