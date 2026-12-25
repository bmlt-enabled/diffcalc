var test = require('node:test');
var assert = require('node:assert/strict');
var path = require('path');
var ejs = require('ejs');
var location = require('../middleware/location');
var countries = require('../middleware/countries');
var states = require('../middleware/states');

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

// ---------- Venue state / province ----------

test('state from a formatted address, with or without a postal code', function() {
    assert.equal(location.stateFromAddress('Paramus, NJ 07652, USA'), 'NJ');
    assert.equal(location.stateFromAddress('1 Main St, Paramus, NJ 07652-1234, USA'), 'NJ');
    assert.equal(location.stateFromAddress('Asheville, NC, USA'), 'NC');
    assert.equal(location.stateFromAddress('255 Front St W, Toronto, ON M5V 2W6, Canada'), 'ON');
    assert.equal(location.stateFromAddress('New York, USA'), 'NY');
});

test('state from a formatted address is blank when missing, unknown or in another country', function() {
    ['', null, undefined, 'USA', 'Paramus, USA', 'Paramus, ZZ 07652, USA', 'Toronto, NJ, Canada',
        'Paris, France', 'Perth WA 6000, Australia', '1 Main St, Atlantis'].forEach(function(address) {
        assert.equal(location.stateFromAddress(address), '', String(address));
    });
});

test('state from a geocoding result prefers the administrative_area_level_1 component', function() {
    function result(state, country, address) {
        return {
            formatted_address: address,
            address_components: [
                Object.assign({ types: ['administrative_area_level_1', 'political'] }, state),
                Object.assign({ types: ['country', 'political'] }, country)
            ]
        };
    }
    var us = { long_name: 'United States', short_name: 'US' };
    var canada = { long_name: 'Canada', short_name: 'CA' };
    assert.equal(location.stateFromResult(result({ long_name: 'New Jersey', short_name: 'NJ' }, us, 'Somewhere, USA')), 'NJ');
    assert.equal(location.stateFromResult(result({ long_name: 'Québec', short_name: 'Québec' }, canada, 'Canada')), 'QC');
    assert.equal(location.stateFromResult(result({ long_name: 'Nowhere', short_name: 'ZZ' }, us, 'X, USA')), '');
    assert.equal(location.stateFromResult(result({ long_name: 'Western Australia', short_name: 'WA' },
        { long_name: 'Australia', short_name: 'AU' }, 'Perth WA 6000, Australia')), '');
    assert.equal(location.stateFromResult({ formatted_address: 'Asheville, NC, USA' }), 'NC');
    assert.equal(location.stateFromResult(null), '');
});

test('the state lists are complete, alphabetical and match their own lookups', function() {
    assert.equal(states.LISTS['United States'].length, 51);
    assert.equal(states.LISTS['Canada'].length, 13);
    Object.keys(states.LISTS).forEach(function(country) {
        assert.ok(countries.isListed(country));
        var names = states.LISTS[country].map(function(s) { return s.name; });
        assert.deepEqual(names, names.slice().sort());
        states.LISTS[country].forEach(function(s) {
            assert.equal(states.find(country, s.code), s.code);
            assert.equal(states.find(country, s.name), s.code);
        });
    });
    assert.equal(states.find('United States', 'n.j.'), 'NJ');
    assert.equal(states.find('France', 'NJ'), '');
    assert.equal(states.find('constructor', 'name'), '');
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

test('optional: a pre-selected state and country without a city mean location was left out', function() {
    var body = { fromCity: ' ', fromState: 'NJ', fromCountry: 'United States' };
    assert.deepEqual(location.readLocation(body, 'optional'), { from: '', error: null });
});

test('a listed country takes only its own states, by code or name; others keep free text', function() {
    function read(state, country) {
        return location.readLocation({ fromCity: 'X', fromState: state, fromCountry: country }, 'optional');
    }
    assert.equal(read('New Jersey', 'United States').from, 'X, NJ, United States');
    assert.equal(read('on', 'Canada').from, 'X, ON, Canada');
    assert.equal(read('NJ', 'Canada').error, 'location-incomplete');
    assert.equal(read('Narnia', 'United States').error, 'location-incomplete');
    assert.equal(read('Bavaria', 'Germany').from, 'X, Bavaria, Germany');
});

test('without JavaScript the typed state counts for another country, not the venue\'s', function() {
    function read(other, country, mode) {
        return location.readLocation(
            { fromCity: 'X', fromState: 'NJ', fromStateOther: other, fromCountry: country }, mode || 'optional');
    }
    assert.equal(read('', 'United States').from, 'X, NJ, United States');
    assert.equal(read('Ontario', 'Canada').from, 'X, ON, Canada');
    assert.equal(read('Bavaria', 'Germany').from, 'X, Bavaria, Germany');
    assert.equal(read('', 'Germany').error, 'location-incomplete');
    assert.equal(read('', 'Germany', 'required').error, 'location-required');
    assert.equal(read('', 'Canada').error, 'location-incomplete');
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
    var result = location.readLocation({ fromCity: long, fromState: long, fromCountry: 'France' }, 'required');
    assert.equal(result.from.length, location.MAX_PART_LENGTH * 2 + ', , France'.length);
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
        stateChoices: states.choices('United States', 'NJ'),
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

function stateOptions(html) {
    var select = html.match(/<select[^>]*id="FromState"[^]*?<\/select>/)[0];
    return Array.from(select.matchAll(/<option value="([^"]*)"( selected)?>([^<]*)</g), function(match) {
        return { value: match[1], selected: !!match[2], label: match[3] };
    });
}

test('State / Province is a dropdown of the venue country with its state selected', async function() {
    var html = await renderForm({ stateChoices: states.choices('Canada', 'ON') });
    var options = stateOptions(html);
    assert.equal(options.length, 14);
    assert.deepEqual(options.filter(function(o) { return o.selected; }), [{ value: 'ON', selected: true, label: 'Ontario' }]);
    assert.match(html, /<noscript>[^]*name="fromStateOther"[^]*<\/noscript>/);
});

test('an unknown venue state selects nothing', async function() {
    for (var name of ['', undefined, null, 'ON', '"><b>']) {
        var options = stateOptions(await renderForm({ stateChoices: states.choices('United States', name) }));
        assert.equal(options.length, 52);
        assert.ok(!options.some(function(o) { return o.selected; }));
    }
});

test('State / Province is free text for a venue country without a list', async function() {
    for (var name of ['France', '', undefined]) {
        var html = await renderForm({ stateChoices: states.choices(name, 'NJ') });
        assert.match(fieldTag(html, 'FromState'), /^<input[^>]*type="text"/);
        assert.ok(!/value="NJ"|<noscript>/.test(html));
    }
});

test('a State dropdown is not natively required: without JavaScript another country leaves it blank', async function() {
    var html = await renderForm({ locationMode: 'required' });
    assert.ok(!/\srequired/.test(fieldTag(html, 'FromState')));
});

test('required mode marks all three fields required; optional marks none', async function() {
    var required = await renderForm({ locationMode: 'required', stateChoices: states.choices('France', '') });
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

// ---------- Map label ----------

// A geocoding result from { type: 'Name' } or { type: ['Long', 'Short'] }.
function result(parts, address) {
    return {
        formatted_address: address || '',
        address_components: Object.keys(parts).map(function(type) {
            var names = [].concat(parts[type]);
            return { long_name: names[0], short_name: names[1] || names[0], types: [type, 'political'] };
        })
    };
}

var US = ['United States', 'US'];

test('map label is city, state and country, with the code for listed states', function() {
    assert.equal(location.labelFromResult(result({
        locality: 'Asheville', administrative_area_level_2: 'Buncombe County',
        administrative_area_level_1: ['North Carolina', 'NC'], country: US
    })), 'Asheville, NC, United States');
    assert.equal(location.labelFromResult(result({
        locality: 'Toronto', administrative_area_level_1: ['Ontario', 'ON'], country: ['Canada', 'CA']
    })), 'Toronto, ON, Canada');
    assert.equal(location.labelFromResult(result({
        locality: 'Munich', administrative_area_level_1: ['Bavaria', 'BY'], country: ['Germany', 'DE']
    })), 'Munich, Bavaria, Germany');
});

test('map label finds towns that are not a "locality"', function() {
    assert.equal(location.labelFromResult(result({
        postal_town: 'Reading', administrative_area_level_1: 'England', country: ['United Kingdom', 'GB']
    })), 'Reading, England, United Kingdom');
    assert.equal(location.labelFromResult(result({
        sublocality_level_2: 'Some Blocks', sublocality_level_1: 'Brooklyn', administrative_area_level_1: ['New York', 'NY'], country: US
    })), 'Brooklyn, NY, United States');
});

test('map label leaves out missing or repeated parts', function() {
    assert.equal(location.labelFromResult(result({ administrative_area_level_1: ['Ohio', 'OH'], country: US })), 'OH, United States');
    assert.equal(location.labelFromResult(result({ locality: 'Suva', country: ['Fiji', 'FJ'] })), 'Suva, Fiji');
    assert.equal(location.labelFromResult(result({ locality: 'Singapore', country: ['Singapore', 'SG'] })), 'Singapore');
    assert.equal(location.labelFromResult(result({
        locality: 'Berlin', administrative_area_level_1: 'Berlin', country: ['Germany', 'DE']
    })), 'Berlin, Germany');
    [null, {}, result({}, '1 Main St, Paramus, NJ 07652, USA'), { address_components: [null, {}] }].forEach(function(bad) {
        assert.equal(location.labelFromResult(bad), '');
    });
});

test('map label of a street address has no street or postal code', function() {
    assert.equal(location.labelFromResult(result({
        subpremise: '4B', street_number: '255', route: ['Front Street West', 'Front St W'], neighborhood: 'Entertainment District',
        locality: 'Toronto', administrative_area_level_1: ['Ontario', 'ON'], country: ['Canada', 'CA'], postal_code: 'M5V 2W6'
    }, '255 Front St W #4B, Toronto, ON M5V 2W6, Canada')), 'Toronto, ON, Canada');
});
