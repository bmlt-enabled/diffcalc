var test = require('node:test');
var assert = require('node:assert/strict');
var path = require('path');
var ejs = require('ejs');
var location = require('../middleware/location');

// ---------- Venue country ----------

test('country from a formatted address is its last part', function() {
    assert.equal(location.countryFromAddress('123 Main St, Paramus, NJ 07652, USA'), 'United States');
    assert.equal(location.countryFromAddress('Toronto, ON, Canada'), 'Canada');
    assert.equal(location.countryFromAddress('London, UK'), 'United Kingdom');
    assert.equal(location.countryFromAddress('Paris, France'), 'France');
});

test('country from a formatted address is blank when there is none', function() {
    assert.equal(location.countryFromAddress(''), '');
    assert.equal(location.countryFromAddress(null), '');
    assert.equal(location.countryFromAddress(undefined), '');
    assert.equal(location.countryFromAddress('Somewhere, 07652'), '');
});

test('country from a geocoding result prefers the country component', function() {
    assert.equal(location.countryFromResult({
        formatted_address: 'Mexico City, CDMX, Mexico',
        address_components: [
            { long_name: 'Mexico City', types: ['locality'] },
            { long_name: 'Mexico', short_name: 'MX', types: ['country', 'political'] }
        ]
    }), 'Mexico');
    assert.equal(location.countryFromResult({ formatted_address: 'Asheville, NC, USA' }), 'United States');
    assert.equal(location.countryFromResult(null), '');
});

// ---------- Reading the posted City / State / Country ----------

test('all three fields combine into one "from" string', function() {
    var body = { fromCity: ' Elmwood Park ', fromState: 'NJ ', fromCountry: ' United States' };
    assert.deepEqual(location.readLocation(body, 'optional'), { from: 'Elmwood Park, NJ, United States', error: null });
    assert.deepEqual(location.readLocation(body, 'required'), { from: 'Elmwood Park, NJ, United States', error: null });
});

test('optional: a pre-filled country alone means location was left out', function() {
    var body = { fromCity: '', fromState: '  ', fromCountry: 'United States' };
    assert.deepEqual(location.readLocation(body, 'optional'), { from: '', error: null });
    assert.deepEqual(location.readLocation({}, 'optional'), { from: '', error: null });
});

test('optional: a bare city needs its state / province', function() {
    var body = { fromCity: 'Elmwood Park', fromState: '', fromCountry: 'United States' };
    assert.deepEqual(location.readLocation(body, 'optional'), { from: '', error: 'location-incomplete' });
});

test('optional: a state / province needs its city', function() {
    var body = { fromCity: ' ', fromState: 'NJ', fromCountry: 'United States' };
    assert.deepEqual(location.readLocation(body, 'optional'), { from: '', error: 'location-incomplete' });
});

test('optional: country may be cleared', function() {
    var body = { fromCity: 'Elmwood Park', fromState: 'NJ', fromCountry: '' };
    assert.deepEqual(location.readLocation(body, 'optional'), { from: 'Elmwood Park, NJ', error: null });
});

test('required: city, state / province and country are all needed', function() {
    [
        { fromCity: '', fromState: 'NJ', fromCountry: 'United States' },
        { fromCity: 'Elmwood Park', fromState: '', fromCountry: 'United States' },
        { fromCity: 'Elmwood Park', fromState: 'NJ', fromCountry: '  ' },
        {}
    ].forEach(function(body) {
        assert.deepEqual(location.readLocation(body, 'required'), { from: '', error: 'location-required' });
    });
});

test('non-string posted values are treated as blank', function() {
    var body = { fromCity: ['a', 'b'], fromState: { x: 1 }, fromCountry: 5 };
    assert.deepEqual(location.readLocation(body, 'optional'), { from: '', error: null });
});

test('each part is capped in length', function() {
    var long = 'x'.repeat(500);
    var result = location.readLocation({ fromCity: long, fromState: long, fromCountry: long }, 'required');
    assert.equal(result.from.length, location.MAX_PART_LENGTH * 3 + 4);
});

// ---------- Attendee form ----------

function renderForm(locals) {
    return ejs.renderFile(path.join(__dirname, '..', 'views', 'index.ejs'), Object.assign({
        hash: 'abc',
        configuration: { title: 'Test event' },
        travelEnabled: true,
        emailMode: 'off',
        locationMode: 'optional',
        venueCountry: 'United States',
        error: null
    }, locals));
}

function inputTag(html, id) {
    var match = html.match(new RegExp('<input[^>]*id="' + id + '"[^>]*>'));
    assert.ok(match, 'form has #' + id);
    return match[0];
}

test('form has separate City, State / Province and Country fields with autofill hints', async function() {
    var html = await renderForm({});
    assert.ok(!/name="from"/.test(html), 'the single "from" input is gone');
    assert.match(inputTag(html, 'FromCity'), /name="fromCity"/);
    assert.match(inputTag(html, 'FromCity'), /autocomplete="address-level2"/);
    assert.match(inputTag(html, 'FromState'), /name="fromState"/);
    assert.match(inputTag(html, 'FromState'), /autocomplete="address-level1"/);
    assert.match(inputTag(html, 'FromCountry'), /name="fromCountry"/);
    assert.match(inputTag(html, 'FromCountry'), /autocomplete="country-name"/);
});

test('Country is pre-filled from the venue and stays editable', async function() {
    var html = await renderForm({ venueCountry: 'Canada' });
    var country = inputTag(html, 'FromCountry');
    assert.match(country, /value="Canada"/);
    assert.ok(!/readonly|disabled/.test(country));
});

test('Country is escaped and blank without a venue country', async function() {
    assert.match(inputTag(await renderForm({ venueCountry: '' }), 'FromCountry'), /value=""/);
    assert.match(inputTag(await renderForm({ venueCountry: '"><b>' }), 'FromCountry'), /value="&#34;&gt;&lt;b&gt;"/);
});

test('required mode marks all three fields required; optional marks none', async function() {
    var required = await renderForm({ locationMode: 'required' });
    ['FromCity', 'FromState', 'FromCountry'].forEach(function(id) {
        assert.match(inputTag(required, id), /\srequired/);
    });
    assert.match(required, /data-location-mode="required"/);

    var optional = await renderForm({ locationMode: 'optional' });
    ['FromCity', 'FromState', 'FromCountry'].forEach(function(id) {
        assert.ok(!/\srequired/.test(inputTag(optional, id)));
    });
    assert.match(optional, /\(optional\)/);
});

test('no location fields when travel is off', async function() {
    var html = await renderForm({ travelEnabled: false });
    assert.ok(!/FromCity|FromState|FromCountry/.test(html));
});

test('the location errors are shown', async function() {
    assert.match(await renderForm({ error: 'location-incomplete' }), /both the city and the state or province/);
    assert.match(await renderForm({ error: 'location-required' }), /city, state or province, and country/);
});
