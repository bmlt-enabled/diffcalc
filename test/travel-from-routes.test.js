// End-to-end: the attendee form's City / State / Province / Country fields
// through the real routes and a throwaway SQLite database, with the Geo API
// faked. node --test runs each file in its own process, so the environment
// set here is this file's alone.
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var { duplexPair } = require('stream');

var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diffcalc-test-'));
process.env.TURSO_DATABASE_URL = 'file:' + path.join(dir, 'test.db');
process.env.GEO_API_URL = 'https://geo.example';
process.env.GEO_API_KEY = 'sk-test-key';
process.env.CONFIGURE_PASSWORD = 'pw';
process.env.NODE_ENV = 'test';

// The selected <option> of the Country dropdown.
function selectedCountry(html) {
    var select = html.match(/<select[^>]*id="FromCountry"[^]*?<\/select>/)[0];
    return (select.match(/<option value="([^"]*)" selected>/) || [])[1];
}

// The selected <option> of the State / Province dropdown.
function selectedState(html) {
    var select = html.match(/<select[^>]*id="FromState"[^]*?<\/select>/)[0];
    return (select.match(/<option value="([^"]*)" selected>/) || [])[1];
}

var app = require('../app');
var store = require('../middleware/store');

var server;
var geoSearches = [];
var realFetch = global.fetch;

// Fake Geo API: answers with a result for whatever was searched.
var places = {
    'Elmwood Park, NJ, United States': {
        formatted_address: 'Elmwood Park, NJ 07407, USA',
        address_components: [
            { long_name: 'Elmwood Park', short_name: 'Elmwood Park', types: ['locality', 'political'] },
            { long_name: 'New Jersey', short_name: 'NJ', types: ['administrative_area_level_1', 'political'] },
            { long_name: '07407', short_name: '07407', types: ['postal_code'] },
            { long_name: 'United States', short_name: 'US', types: ['country', 'political'] }
        ],
        geometry: { location: { lat: 40.9040, lng: -74.1185 } }
    },
    'Garden State Plaza': {
        formatted_address: '1 Garden State Plaza, Paramus, NJ 07652, USA',
        address_components: [{ long_name: 'United States', short_name: 'US', types: ['country', 'political'] }],
        geometry: { location: { lat: 40.9176, lng: -74.0754 } }
    },
    'Toronto Convention Centre': {
        formatted_address: '255 Front St W, Toronto, ON M5V 2W6, Canada',
        address_components: [
            { long_name: '255', short_name: '255', types: ['street_number'] },
            { long_name: 'Front Street West', short_name: 'Front St W', types: ['route'] },
            { long_name: 'Toronto', short_name: 'Toronto', types: ['locality', 'political'] },
            { long_name: 'Ontario', short_name: 'ON', types: ['administrative_area_level_1', 'political'] },
            { long_name: 'Canada', short_name: 'CA', types: ['country', 'political'] }
        ],
        geometry: { location: { lat: 43.6435, lng: -79.3871 } }
    }
};

test.before(async function() {
    global.fetch = async function(url, options) {
        if (String(url).indexOf(process.env.GEO_API_URL) !== 0) {
            return realFetch(url, options);
        }
        var search = new URL(url).searchParams.get('search');
        geoSearches.push(search);
        var result = places[search];
        return {
            ok: true,
            status: 200,
            json: async function() {
                return result ? { status: 'OK', results: [result] } : { status: 'ZERO_RESULTS', results: [] };
            }
        };
    };
    // Never listens: each request gets an in-memory connection (see connect),
    // so the tests need no port and run where binding one isn't allowed.
    server = http.createServer(app);
});

test.after(function() {
    global.fetch = realFetch;
    fs.rmSync(dir, { recursive: true, force: true });
});

function connect() {
    var pair = duplexPair();
    server.emit('connection', pair[0]);
    return pair[1];
}

// A real HTTP request through the app's server. Never follows redirects.
function request(method, urlPath, form, cookie) {
    return new Promise(function(resolve, reject) {
        var body = form ? new URLSearchParams(form).toString() : '';
        var req = http.request({
            createConnection: connect,
            path: urlPath,
            method: method,
            headers: Object.assign(
                { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
                cookie ? { Cookie: cookie } : {}
            )
        }, function(res) {
            var chunks = [];
            res.on('data', function(c) { chunks.push(c); });
            res.on('end', function() {
                resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() });
            });
        });
        req.on('error', reject);
        req.end(body);
    });
}

function saveConfig(hash, config) {
    return new Promise(function(resolve) { store.saveConfig(hash, config, resolve); });
}

function getConfig(hash) {
    return new Promise(function(resolve) { store.getConfig(hash, resolve); });
}

function getRecord(hash, key) {
    return new Promise(function(resolve) { store.get(hash, key, resolve); });
}

// The organiser's edit address for a record.
async function editUrl(hash, key) {
    var row = (await store.list(hash)).find(function(item) { return item.key === key; });
    return '/' + hash + '/record/edit/' + row.id;
}

function attendee(name, place) {
    return Object.assign({ firstname: name, lastname: 'G', month: '1', day: '2', year: '2010' }, place);
}

function keyFor(name) {
    return name.toLowerCase() + '_g_1-2-2010';
}

// A venue saved before the country column existed: country comes from the address.
async function legacyVenueEvent(hash, mode) {
    await saveConfig(hash, {
        title: 'Event ' + hash,
        message: '',
        locationMode: mode,
        venue: { label: 'Garden State Plaza', address: '1 Garden State Plaza, Paramus, NJ 07652, USA', lat: 40.9176, lon: -74.0754 }
    });
}

test('an already-configured venue pre-selects State and Country without being re-saved', async function() {
    await legacyVenueEvent('legacy', 'optional');
    var config = await getConfig('legacy');
    assert.equal(config.venueCountry, 'United States');
    assert.equal(config.venueState, 'NJ');

    var page = await request('GET', '/legacy');
    assert.equal(page.status, 200);
    assert.equal(selectedCountry(page.body), 'United States');
    assert.equal(selectedState(page.body), 'NJ');
});

test('geocoding a venue on the configure page stores its country and state', async function() {
    var login = await request('POST', '/toronto/configure/login', { password: 'pw' });
    var cookie = login.headers['set-cookie'].map(function(c) { return c.split(';')[0]; }).join('; ');

    var saved = await request('POST', '/toronto/configure/save', {
        title: 'Toronto event', message: '', venue: 'Toronto Convention Centre', emailMode: 'off', locationMode: 'optional'
    }, cookie);
    assert.equal(saved.status, 302);

    var config = await getConfig('toronto');
    assert.equal(config.venueAddress, '255 Front St W, Toronto, ON M5V 2W6, Canada');
    assert.equal(config.venueCountry, 'Canada');
    assert.equal(config.venueState, 'ON');
    var page = await request('GET', '/toronto');
    assert.equal(selectedCountry(page.body), 'Canada');
    assert.equal(selectedState(page.body), 'ON');

    // The column itself, not the fallback from the address.
    var db = require('@libsql/client').createClient({ url: process.env.TURSO_DATABASE_URL });
    var row = (await db.execute("SELECT venue_state FROM events WHERE hash = 'toronto'")).rows[0];
    db.close();
    assert.equal(row.venue_state, 'ON');
});

test('a stored venue country that is not on the list falls back without crashing', async function() {
    await saveConfig('odd', {
        title: 'Odd', message: '', locationMode: 'optional',
        venue: { label: 'V', address: '1 Main St, Atlantis', country: 'Atlantis', lat: 1, lon: 2 }
    });
    var page = await request('GET', '/odd');
    assert.equal(page.status, 200);
    assert.equal(selectedCountry(page.body), undefined);
    assert.ok(!/Atlantis/.test(page.body));
});

test('venues abroad or with an unknown state render without a pre-selected state', async function() {
    await saveConfig('paris', {
        title: 'Paris', message: '', locationMode: 'optional',
        venue: { label: 'V', address: '1 Rue X, 75001 Paris, France', country: 'France', lat: 48.8, lon: 2.3 }
    });
    var page = await request('GET', '/paris');
    assert.equal(page.status, 200);
    assert.match(page.body, /<input[^>]*id="FromState"/);

    await saveConfig('oddstate', {
        title: 'Odd state', message: '', locationMode: 'optional',
        venue: { label: 'V', address: 'Somewhere, USA', country: 'United States', state: 'ZZ', lat: 40, lon: -74 }
    });
    page = await request('GET', '/oddstate');
    assert.equal(page.status, 200);
    assert.equal(selectedState(page.body), undefined);
});

test('a posted state not on the country\'s list is neither geocoded nor stored; free text works elsewhere', async function() {
    await legacyVenueEvent('states', 'optional');
    geoSearches = [];
    var res = await request('POST', '/states/submit', attendee('Gus', {
        fromCity: 'Toronto', fromState: 'NJ', fromCountry: 'Canada'
    }));
    assert.equal(res.headers.location, '/states?error=location-incomplete');
    assert.deepEqual(geoSearches, []);
    assert.equal(await getRecord('states', keyFor('Gus')), null);

    res = await request('POST', '/states/submit', attendee('Gus', {
        fromCity: 'Munich', fromState: 'NJ', fromStateOther: 'Bavaria', fromCountry: 'Germany'
    }));
    assert.equal(res.status, 200);
    assert.deepEqual(geoSearches, ['Munich, Bavaria, Germany']);
    var record = await getRecord('states', keyFor('Gus'));
    assert.equal(record.from, 'Munich, Bavaria, Germany');
    assert.equal(record.fromStateOther, undefined);
});

test('a posted country that is not on the list is neither geocoded nor stored', async function() {
    await legacyVenueEvent('unlisted', 'optional');
    geoSearches = [];
    var res = await request('POST', '/unlisted/submit', attendee('Fay', {
        fromCity: 'Elmwood Park', fromState: 'NJ', fromCountry: 'Untied States'
    }));
    assert.equal(res.status, 200);
    assert.deepEqual(geoSearches, ['Elmwood Park, NJ']);
    var record = await getRecord('unlisted', keyFor('Fay'));
    assert.equal(record.from, 'Elmwood Park, NJ');
    assert.ok(!/Untied/.test(JSON.stringify(record)));

    await legacyVenueEvent('unlistedreq', 'required');
    geoSearches = [];
    res = await request('POST', '/unlistedreq/submit', attendee('Fay', {
        fromCity: 'Elmwood Park', fromState: 'NJ', fromCountry: 'Untied States'
    }));
    assert.equal(res.headers.location, '/unlistedreq?error=location-required');
    assert.deepEqual(geoSearches, []);
    assert.equal(await getRecord('unlistedreq', keyFor('Fay')), null);
});

test('City, State / Province and Country are combined, geocoded and stored as "from"', async function() {
    await legacyVenueEvent('combined', 'optional');
    geoSearches = [];

    var res = await request('POST', '/combined/submit', attendee('Ann', {
        fromCity: 'Elmwood Park', fromState: 'NJ', fromCountry: 'United States'
    }));
    assert.equal(res.status, 200);
    assert.deepEqual(geoSearches, ['Elmwood Park, NJ, United States']);

    var record = await getRecord('combined', keyFor('Ann'));
    assert.equal(record.from, 'Elmwood Park, NJ, United States');
    assert.equal(record.fromAddress, 'Elmwood Park, NJ 07407, USA');
    assert.equal(record.fromLabel, 'Elmwood Park, NJ, United States');
    assert.equal(typeof record.miles, 'number');
    assert.equal(record.fromCity, undefined);
    assert.equal(record.fromState, undefined);
    assert.equal(record.fromCountry, undefined);
});

test('optional: leaving City blank with the pre-selected State and Country skips geocoding', async function() {
    await legacyVenueEvent('skip', 'optional');
    geoSearches = [];

    var res = await request('POST', '/skip/submit', attendee('Bob', {
        fromCity: '', fromState: 'NJ', fromCountry: 'United States'
    }));
    assert.equal(res.status, 200);
    assert.deepEqual(geoSearches, []);

    var record = await getRecord('skip', keyFor('Bob'));
    assert.ok(record, 'clean time saved');
    assert.equal(record.from, undefined);
    assert.equal(record.miles, undefined);
    assert.equal(record.fromCountry, undefined);
});

test('optional: a bare city is sent back for its state / province', async function() {
    await legacyVenueEvent('bare', 'optional');
    geoSearches = [];

    var res = await request('POST', '/bare/submit', attendee('Cat', {
        fromCity: 'Elmwood Park', fromState: '', fromCountry: 'United States'
    }));
    assert.equal(res.status, 302);
    assert.equal(res.headers.location, '/bare?error=location-incomplete');
    assert.deepEqual(geoSearches, []);
    assert.equal(await getRecord('bare', keyFor('Cat')), null);
});

test('required: City, State / Province and Country must all be given', async function() {
    await legacyVenueEvent('req', 'required');

    var missingCountry = await request('POST', '/req/submit', attendee('Dee', {
        fromCity: 'Elmwood Park', fromState: 'NJ', fromCountry: ''
    }));
    assert.equal(missingCountry.status, 302);
    assert.equal(missingCountry.headers.location, '/req?error=location-required');

    var nothing = await request('POST', '/req/submit', attendee('Dee', { fromCountry: 'United States' }));
    assert.equal(nothing.headers.location, '/req?error=location-required');
    assert.equal(await getRecord('req', keyFor('Dee')), null);

    var ok = await request('POST', '/req/submit', attendee('Dee', {
        fromCity: 'Elmwood Park', fromState: 'NJ', fromCountry: 'United States'
    }));
    assert.equal(ok.status, 200);
    assert.equal((await getRecord('req', keyFor('Dee'))).from, 'Elmwood Park, NJ, United States');
});

test('a posted "from" is ignored: only the split fields count', async function() {
    await legacyVenueEvent('posted', 'optional');
    var res = await request('POST', '/posted/submit', attendee('Eve', { from: 'Chicago', fromCountry: 'United States' }));
    assert.equal(res.status, 200);
    assert.equal((await getRecord('posted', keyFor('Eve'))).from, undefined);
});

test('the edit page still shows a record\'s combined "from"', async function() {
    var login = await request('POST', '/combined/configure/login', { password: 'pw' });
    var cookie = login.headers['set-cookie'].map(function(c) { return c.split(';')[0]; }).join('; ');
    var page = await request('GET', await editUrl('combined', keyFor('Ann')), null, cookie);
    assert.equal(page.status, 200);
    assert.match(page.body, /name="from"[^>]*value="Elmwood Park, NJ, United States"/);
});

test('editing keeps the map label unless the location changes, and never takes a posted one', async function() {
    await legacyVenueEvent('relabel', 'optional');
    await request('POST', '/relabel/submit', attendee('Ann', {
        fromCity: 'Elmwood Park', fromState: 'NJ', fromCountry: 'United States', fromLabel: 'Forged'
    }));
    var login = await request('POST', '/relabel/configure/login', { password: 'pw' });
    var cookie = login.headers['set-cookie'].map(function(c) { return c.split(';')[0]; }).join('; ');
    var url = await editUrl('relabel', keyFor('Ann'));

    async function labelAfterEdit(from) {
        var res = await request('POST', url, attendee('Ann', { from: from, fromLabel: 'Forged' }), cookie);
        assert.equal(res.headers.location, '/relabel/configure');
        return (await getRecord('relabel', keyFor('Ann'))).fromLabel;
    }

    geoSearches = [];
    assert.equal(await labelAfterEdit('Elmwood Park, NJ, United States'), 'Elmwood Park, NJ, United States');
    assert.deepEqual(geoSearches, []);
    assert.equal(await labelAfterEdit('Toronto Convention Centre'), 'Toronto, ON, Canada');
    assert.equal(await labelAfterEdit('Nowhere at all'), undefined);
});

// ---------- Total page map ----------

function saveRecord(hash, name, travel) {
    return new Promise(function(resolve) {
        store.save(hash, keyFor(name), Object.assign(attendee(name), travel), resolve);
    });
}

function dots(body) {
    var svg = body.match(/<svg class="travel-map__svg"[\s\S]*?<\/svg>/);
    return svg ? svg[0].match(/class="travel-map__dot"/g).length : 0;
}

var ELMWOOD = { from: 'Elmwood Park, NJ', fromAddress: 'Elmwood Park, NJ 07407, USA', fromLabel: 'Elmwood Park, NJ, United States', fromLat: 40.9040, fromLon: -74.1185, miles: 2 };
var TORONTO = { from: 'Toronto, ON', fromAddress: '255 Front St W, Toronto, ON M5V 2W6, Canada', fromLabel: 'Toronto, ON, Canada', fromLat: 43.6532, fromLon: -79.3832, miles: 335 };

// The accessible names of the dots, which are also their tooltips.
function dotLabels(body) {
    return Array.from(body.matchAll(/class="travel-map__place"[^>]* aria-label="([^"]*)"/g), function(m) { return m[1]; });
}

test('total page maps one labelled dot per origin plus the venue, with no personal details', async function() {
    await legacyVenueEvent('map', 'optional');
    await saveRecord('map', 'Zebulon', ELMWOOD);
    await saveRecord('map', 'Quentin', ELMWOOD);
    await saveRecord('map', 'Wilhelmina', TORONTO);
    await saveRecord('map', 'Xavier', {});

    var page = await request('GET', '/map/total');
    assert.equal(page.status, 200);
    assert.equal(dots(page.body), 2);
    assert.match(page.body, /class="travel-map__count"[^>]*>2</);
    assert.match(page.body, /Map of the 2 places/);
    var svg = page.body.match(/<svg class="travel-map__svg"[\s\S]*?<\/svg>/)[0];
    assert.equal(svg.match(/class="travel-map__venue"/g).length, 1);
    assert.deepEqual(dotLabels(page.body), ['Elmwood Park, NJ, United States · 2 people', 'Toronto, ON, Canada']);
    assert.doesNotMatch(svg.match(/^<svg[^>]*>/)[0], /role="img"/, 'would hide the labels from screen readers');
    assert.match(page.body, /<script src="\/javascripts\/travel-map\.js" defer>/);
    assert.doesNotMatch(page.body, /Zebulon|Quentin|Wilhelmina|Xavier|2010|07407|Front St|M5V/i);
});

test('total page escapes labels, and shows a dot without one but gives it no tooltip', async function() {
    await legacyVenueEvent('map-escape', 'optional');
    await saveRecord('map-escape', 'Ann', Object.assign({}, TORONTO, { fromLabel: '"><script>x</script> & Co' }));
    await saveRecord('map-escape', 'Bob', Object.assign({}, ELMWOOD, { fromLabel: undefined }));

    var page = await request('GET', '/map-escape/total');
    assert.equal(dots(page.body), 2);
    assert.deepEqual(dotLabels(page.body), ['&#34;&gt;&lt;script&gt;x&lt;/script&gt; &amp; Co']);
    assert.doesNotMatch(page.body, /<script>x/);
    assert.doesNotMatch(page.body, /Elmwood/, 'typed text and address are never a fallback');
});

test('total page has no map without geocoded records, without a venue, or with the location off', async function() {
    await legacyVenueEvent('map-empty', 'optional');
    await saveRecord('map-empty', 'Ann', {});

    await legacyVenueEvent('map-off', 'off');
    await saveRecord('map-off', 'Ann', ELMWOOD);

    await saveConfig('map-no-venue', { title: 'No venue', message: '' });
    await saveRecord('map-no-venue', 'Ann', ELMWOOD);

    for (var hash of ['map-empty', 'map-off', 'map-no-venue', 'map-never-configured']) {
        var page = await request('GET', '/' + hash + '/total');
        assert.equal(page.status, 200, hash);
        assert.doesNotMatch(page.body, /travel-map/, hash);
    }
});

test('total page has no map when the travel feature is off', async function() {
    var key = process.env.GEO_API_KEY;
    delete process.env.GEO_API_KEY;
    try {
        assert.doesNotMatch((await request('GET', '/map/total')).body, /travel-map/);
    } finally {
        process.env.GEO_API_KEY = key;
    }
});
