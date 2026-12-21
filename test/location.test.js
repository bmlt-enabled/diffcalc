var test = require('node:test');
var assert = require('node:assert/strict');
var path = require('path');
var ejs = require('ejs');
var location = require('../middleware/location');
var countries = require('../middleware/countries');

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

test('a venue country that is not on the list comes back blank', function() {
    assert.equal(location.countryFromAddress('1 Main St, Atlantis'), '');
    assert.equal(location.countryFromResult({
        formatted_address: '1 Main St, Atlantis',
        address_components: [{ long_name: 'Atlantis', short_name: 'XX', types: ['country'] }]
    }), '');
});

test('the country list is alphabetical, unique and matches its own lookups', function() {
    var sorted = countries.COUNTRIES.slice().sort(function(a, b) { return a.localeCompare(b, 'en'); });
    assert.deepEqual(countries.COUNTRIES, sorted);
    assert.equal(new Set(countries.COUNTRIES).size, countries.COUNTRIES.length);
    countries.COUNTRIES.forEach(function(name) { assert.equal(countries.find(name), name); });
    var targets = Object.values(countries.ALIASES)
        .concat(Object.keys(countries.NEIGHBOURS), Object.values(countries.NEIGHBOURS).flat());
    targets.forEach(function(name) { assert.ok(countries.isListed(name), name); });
});

test('other spellings of a country map onto the list', function() {
    assert.equal(countries.find('USA'), 'United States');
    assert.equal(countries.find('The Bahamas'), 'Bahamas');
    assert.equal(countries.find('St. Lucia'), 'Saint Lucia');
    assert.equal(countries.find('Trinidad & Tobago'), 'Trinidad and Tobago');
    assert.equal(countries.find('Côte d\u2019Ivoire'), 'Côte d\'Ivoire');
    assert.equal(countries.find('Turkey'), 'Türkiye');
    assert.equal(countries.find(null), '');
});

// ---------- Reading the posted City / State / Country ----------

test('all three fields combine into one "from" string', function() {
    var body = { fromCity: ' Elmwood Park ', fromState: 'NJ ', fromCountry: ' United States' };
    assert.deepEqual(location.readLocation(body, 'optional'), { from: 'Elmwood Park, NJ, United States', error: null });
    assert.deepEqual(location.readLocation(body, 'required'), { from: 'Elmwood Park, NJ, United States', error: null });
});

test('optional: a pre-selected country alone means location was left out', function() {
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

test('a country that is not on the list is treated as blank', function() {
    ['Untied States', 'USA', 'united states', '<b>', ['Canada']].forEach(function(country) {
        var body = { fromCity: 'Elmwood Park', fromState: 'NJ', fromCountry: country };
        assert.deepEqual(location.readLocation(body, 'optional'), { from: 'Elmwood Park, NJ', error: null });
        assert.deepEqual(location.readLocation(body, 'required'), { from: '', error: 'location-required' });
    });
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
    var result = location.readLocation({ fromCity: long, fromState: long, fromCountry: 'Canada' }, 'required');
    assert.equal(result.from.length, location.MAX_PART_LENGTH * 2 + ', , Canada'.length);
});

// ---------- Attendee form ----------

function renderForm(locals) {
    return ejs.renderFile(path.join(__dirname, '..', 'views', 'index.ejs'), Object.assign({
        hash: 'abc',
        configuration: { title: 'Test event' },
        travelEnabled: true,
        emailMode: 'off',
        locationMode: 'optional',
        countryChoices: countries.choices('United States'),
        error: null
    }, locals));
}

function fieldTag(html, id) {
    var match = html.match(new RegExp('<(?:input|select)[^>]*id="' + id + '"[^>]*>'));
    assert.ok(match, 'form has #' + id);
    return match[0];
}

function countryOptions(html) {
    var select = html.match(/<select[^>]*id="FromCountry"[^]*?<\/select>/)[0];
    return Array.from(select.matchAll(/<option value="([^"]*)"( selected)?>/g), function(match) {
        return { value: match[1], selected: !!match[2] };
    });
}

test('form has separate City, State / Province and Country fields with autofill hints', async function() {
    var html = await renderForm({});
    assert.ok(!/name="from"/.test(html), 'the single "from" input is gone');
    assert.match(fieldTag(html, 'FromCity'), /name="fromCity"/);
    assert.match(fieldTag(html, 'FromCity'), /autocomplete="address-level2"/);
    assert.match(fieldTag(html, 'FromState'), /name="fromState"/);
    assert.match(fieldTag(html, 'FromState'), /autocomplete="address-level1"/);
    assert.match(fieldTag(html, 'FromCountry'), /name="fromCountry"/);
    assert.match(fieldTag(html, 'FromCountry'), /autocomplete="country-name"/);
});

test('Country is a dropdown with the venue country selected and listed first', async function() {
    var html = await renderForm({ countryChoices: countries.choices('Canada') });
    assert.ok(!/<input[^>]*fromCountry/.test(html), 'the text input is gone');
    assert.ok(!/disabled/.test(fieldTag(html, 'FromCountry')));
    var options = countryOptions(html);
    assert.deepEqual(options.slice(0, 4), [
        { value: '', selected: false },
        { value: 'Canada', selected: true },
        { value: 'United States', selected: false },
        { value: 'Afghanistan', selected: false }
    ]);
    assert.equal(options.filter(function(o) { return o.selected; }).length, 1);
    assert.equal(options.length, 3 + countries.COUNTRIES.length);
});

test('no country is pre-selected when the venue country is unknown or not on the list', async function() {
    for (var name of ['', undefined, 'Atlantis', '"><b>']) {
        var html = await renderForm({ countryChoices: countries.choices(name) });
        var options = countryOptions(html);
        assert.equal(options.length, 1 + countries.COUNTRIES.length);
        assert.ok(!options.some(function(o) { return o.selected; }));
        assert.ok(!/Near this event/.test(html));
    }
});

test('required mode marks all three fields required; optional marks none', async function() {
    var required = await renderForm({ locationMode: 'required' });
    ['FromCity', 'FromState', 'FromCountry'].forEach(function(id) {
        assert.match(fieldTag(required, id), /\srequired/);
    });
    assert.match(required, /data-location-mode="required"/);

    var optional = await renderForm({ locationMode: 'optional' });
    ['FromCity', 'FromState', 'FromCountry'].forEach(function(id) {
        assert.ok(!/\srequired/.test(fieldTag(optional, id)));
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
