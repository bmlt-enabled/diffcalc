var { createClient } = require("@libsql/client");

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

    // Venue columns (added after launch): migrate existing databases in place.
    var venueColumns = [
        'venue_label TEXT',
        'venue_address TEXT',
        'venue_lat REAL',
        'venue_lon REAL'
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
var ready = initializeDatabase().catch(function(err) {
    console.log("Database initialization error: " + err);
});

function rowToConfig(row) {
    return {
        title: row.title,
        message: row.message,
        venueLabel: row.venue_label || '',
        venueAddress: row.venue_address || '',
        venueLat: row.venue_lat == null ? null : Number(row.venue_lat),
        venueLon: row.venue_lon == null ? null : Number(row.venue_lon)
    };
}

module.exports = {
    // Event configuration methods
    // config: { title, message, venue? }. venue is { label, address, lat, lon };
    // leave it undefined to keep the stored venue as it is.
    'saveConfig': async function(hash, config, callback) {
        await ready;
        var db = getClient();

        if (config.venue === undefined) {
            await db.execute({
                sql: `INSERT INTO events (hash, title, message, updated_at)
                      VALUES (?, ?, ?, CURRENT_TIMESTAMP)
                      ON CONFLICT(hash) DO UPDATE SET
                      title = excluded.title,
                      message = excluded.message,
                      updated_at = CURRENT_TIMESTAMP`,
                args: [hash, config.title || '', config.message || '']
            });
        } else {
            var venue = config.venue || {};
            await db.execute({
                sql: `INSERT INTO events (hash, title, message, venue_label, venue_address, venue_lat, venue_lon, updated_at)
                      VALUES (?, ?, ?, ?, ?, ?, ?, CURRENT_TIMESTAMP)
                      ON CONFLICT(hash) DO UPDATE SET
                      title = excluded.title,
                      message = excluded.message,
                      venue_label = excluded.venue_label,
                      venue_address = excluded.venue_address,
                      venue_lat = excluded.venue_lat,
                      venue_lon = excluded.venue_lon,
                      updated_at = CURRENT_TIMESTAMP`,
                args: [
                    hash,
                    config.title || '',
                    config.message || '',
                    venue.label || null,
                    venue.address || null,
                    venue.lat == null ? null : venue.lat,
                    venue.lon == null ? null : venue.lon
                ]
            });
        }

        if (callback != null) callback();
    },

    'getConfig': async function(hash, callback) {
        await ready;
        var db = getClient();

        var result = await db.execute({
            sql: `SELECT title, message, venue_label, venue_address, venue_lat, venue_lon
                  FROM events WHERE hash = ?`,
            args: [hash]
        });

        if (result.rows.length > 0) {
            callback(rowToConfig(result.rows[0]));
        } else {
            callback(null);
        }
    },

    // Submission methods
    'save': async function(hash, key, value, callback) {
        await ready;
        var db = getClient();

        // Never reject: an unhandled rejection here used to crash the server.
        // Callers get the error through the callback instead.
        try {
            await db.execute({
                sql: `INSERT OR REPLACE INTO submissions (hash, key, value) VALUES (?, ?, ?)`,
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
        await ready;
        var db = getClient();

        var result = await db.execute({
            sql: `SELECT key, value FROM submissions WHERE hash = ?`,
            args: [hash]
        });

        var results = {};
        result.rows.forEach(function(row) {
            results[row.key] = row.value;
        });

        callback(results);
    },

    'export': async function(hash, callback) {
        await ready;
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

        callback(exportText);
    },

    'get': async function(hash, key, callback) {
        await ready;
        var db = getClient();

        var result = await db.execute({
            sql: `SELECT value FROM submissions WHERE hash = ? AND key = ?`,
            args: [hash, key]
        });

        if (result.rows.length > 0) {
            callback(JSON.parse(result.rows[0].value));
        } else {
            callback(null);
        }
    },

    'delete': async function(hash, key, callback) {
        await ready;
        var db = getClient();

        var result = await db.execute({
            sql: `DELETE FROM submissions WHERE hash = ? AND key = ?`,
            args: [hash, key]
        });

        if (callback != null) callback(result.rowsAffected);
    }
};
