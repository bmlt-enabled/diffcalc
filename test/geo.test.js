var test = require('node:test');
var assert = require('node:assert/strict');
var geo = require('../middleware/geo');

var realFetch = global.fetch;

function withEnv(url, key, fn) {
    return async function() {
        var saved = { url: process.env.GEO_API_URL, key: process.env.GEO_API_KEY };
        if (url == null) delete process.env.GEO_API_URL; else process.env.GEO_API_URL = url;
        if (key == null) delete process.env.GEO_API_KEY; else process.env.GEO_API_KEY = key;
        try {
            await fn();
        } finally {
            global.fetch = realFetch;
            if (saved.url === undefined) delete process.env.GEO_API_URL; else process.env.GEO_API_URL = saved.url;
            if (saved.key === undefined) delete process.env.GEO_API_KEY; else process.env.GEO_API_KEY = saved.key;
        }
    };
}

function jsonResponse(status, body) {
    return { ok: status >= 200 && status < 300, status: status, json: async function() { return body; } };
}

var OK_BODY = {
    status: 'OK',
    type: 'cache',
    results: [{
        formatted_address: 'Asheville, NC, USA',
        geometry: { location: { lat: 35.5951, lng: -82.5515 } }
    }]
};

test('disabled unless both env vars are set', withEnv(null, 'k', async function() {
    assert.equal(geo.isEnabled(), false);
    global.fetch = function() { throw new Error('should not be called'); };
    assert.equal(await geo.geocode('Asheville, NC'), null);
}));

test('disabled with only a URL', withEnv('https://geo.example', null, async function() {
    assert.equal(geo.isEnabled(), false);
}));

test('geocode sends the documented request and parses the first result', withEnv('https://geo.example/', 'sk-test-key', async function() {
    var seen;
    global.fetch = async function(url, options) {
        seen = { url: new URL(url), options: options };
        return jsonResponse(200, OK_BODY);
    };

    var place = await geo.geocode('  Asheville, NC  ', 'https://diffcalc.example/abc');
    assert.deepEqual(place, { address: 'Asheville, NC, USA', label: '', country: 'United States', state: 'NC', lat: 35.5951, lon: -82.5515 });

    assert.equal(seen.url.origin + seen.url.pathname, 'https://geo.example/api/geocode');
    assert.equal(seen.url.searchParams.get('application'), 'diffcalc');
    assert.equal(seen.url.searchParams.get('search'), 'Asheville, NC');
    assert.equal(seen.url.searchParams.get('referrer'), 'https://diffcalc.example/abc');
    assert.equal(seen.url.searchParams.get('language'), 'en');
    assert.equal(seen.options.headers.Authorization, 'Bearer sk-test-key');
    assert.ok(!seen.url.toString().includes('sk-test-key'), 'key must not be in the URL');
    assert.ok(seen.options.signal, 'request has a timeout signal');
}));

test('country and state come from their address components when there are any', withEnv('https://geo.example', 'k', async function() {
    global.fetch = async function() {
        return jsonResponse(200, {
            status: 'OK',
            results: [{
                formatted_address: 'Toronto, ON, Canada',
                address_components: [
                    { long_name: 'Toronto', short_name: 'Toronto', types: ['locality', 'political'] },
                    { long_name: 'Ontario', short_name: 'ON', types: ['administrative_area_level_1', 'political'] },
                    { long_name: 'Canada', short_name: 'CA', types: ['country', 'political'] }
                ],
                geometry: { location: { lat: 43.65, lng: -79.38 } }
            }]
        });
    };
    var place = await geo.geocode('Toronto');
    assert.equal(place.country, 'Canada');
    assert.equal(place.state, 'ON');
    assert.equal(place.label, 'Toronto, ON, Canada');
}));

test('blank search makes no request', withEnv('https://geo.example', 'k', async function() {
    global.fetch = function() { throw new Error('should not be called'); };
    assert.equal(await geo.geocode('   '), null);
}));

[401, 403, 422, 429, 500, 503].forEach(function(status) {
    test('HTTP ' + status + ' is no location', withEnv('https://geo.example', 'k', async function() {
        global.fetch = async function() { return jsonResponse(status, { error: 'nope' }); };
        assert.equal(await geo.geocode('Asheville, NC'), null);
    }));
});

test('ZERO_RESULTS and empty results are no location', withEnv('https://geo.example', 'k', async function() {
    global.fetch = async function() { return jsonResponse(200, { status: 'ZERO_RESULTS', results: [] }); };
    assert.equal(await geo.geocode('nowhere'), null);
    global.fetch = async function() { return jsonResponse(200, { status: 'OK', results: [] }); };
    assert.equal(await geo.geocode('nowhere'), null);
}));

test('timeouts and network errors are no location, and never log the key', withEnv('https://geo.example', 'sk-secret', async function() {
    var logged = [];
    var warn = console.warn;
    console.warn = function() { logged.push(Array.from(arguments).join(' ')); };
    try {
        global.fetch = async function() {
            var err = new Error('The operation was aborted due to timeout');
            err.name = 'TimeoutError';
            throw err;
        };
        assert.equal(await geo.geocode('Asheville, NC'), null);

        global.fetch = async function() { throw new TypeError('fetch failed'); };
        assert.equal(await geo.geocode('Asheville, NC'), null);

        global.fetch = async function() { return { ok: true, status: 200, json: async function() { throw new SyntaxError('bad json'); } }; };
        assert.equal(await geo.geocode('Asheville, NC'), null);
    } finally {
        console.warn = warn;
    }
    assert.equal(logged.length, 3);
    logged.forEach(function(line) { assert.ok(!line.includes('sk-secret')); });
}));
