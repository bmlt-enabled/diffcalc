// "Where did you travel from?" is three fields on the attendee form: City,
// State / Province and Country. They are combined into the single `from`
// string that is geocoded and stored on the record, so existing records and
// the organisers' edit page keep working with one text field.

var countries = require('./countries');
var states = require('./states');

var MAX_PART_LENGTH = 100;

function clean(value) {
    return (typeof value === 'string' ? value.trim() : '').slice(0, MAX_PART_LENGTH);
}

// Country from a formatted address such as "123 Main St, Asheville, NC 28801, USA".
// Google always ends a formatted address with the country. Used for venues
// saved before the country was stored. '' if it isn't a country we list.
function countryFromAddress(address) {
    if (typeof address !== 'string') return '';
    var parts = address.split(',').map(function(part) { return part.trim(); }).filter(Boolean);
    if (parts.length === 0) return '';
    var last = parts[parts.length - 1];
    // A trailing postal code or number is not a country.
    if (/\d/.test(last)) return '';
    return countries.find(last);
}

// Country from one Google geocoding result: the "country" address component,
// else the end of the formatted address. '' if it isn't a country we list.
function countryFromResult(result) {
    if (!result) return '';
    var components = Array.isArray(result.address_components) ? result.address_components : [];
    for (var i = 0; i < components.length; i++) {
        var component = components[i];
        if (component && Array.isArray(component.types) && component.types.indexOf('country') !== -1) {
            var name = countries.find(component.long_name) || countries.find(component.short_name);
            if (name) return name;
        }
    }
    return countryFromAddress(result.formatted_address);
}

// State / province code from a formatted address: the part before the country,
// without its postal code ("NJ 07652", "ON M5V 2W6"). Used for venues saved
// before the state was stored. '' if it isn't on the country's list.
function stateFromAddress(address) {
    var country = countryFromAddress(address);
    if (!states.hasList(country)) return '';
    var parts = address.split(',').map(function(part) { return part.trim(); }).filter(Boolean);
    var region = parts[parts.length - 2] || '';
    return states.find(country, region.replace(/\s+\S*\d.*$/, ''));
}

// State / province code from one Google geocoding result: the
// "administrative_area_level_1" address component, else the formatted address.
// '' if it isn't on the country's list.
function stateFromResult(result) {
    if (!result) return '';
    var country = countryFromResult(result);
    var components = Array.isArray(result.address_components) ? result.address_components : [];
    for (var i = 0; i < components.length; i++) {
        var component = components[i];
        if (component && Array.isArray(component.types) && component.types.indexOf('administrative_area_level_1') !== -1) {
            var code = states.find(country, component.short_name) || states.find(country, component.long_name);
            if (code) return code;
        }
    }
    return stateFromAddress(result.formatted_address);
}

// What Google calls a town differs by country: most have a "locality", the UK
// a "postal_town"; New York's boroughs are only a "sublocality_level_1" (finer
// levels are neighbourhoods, too precise for the map) and some townships only
// an "administrative_area_level_3".
var CITY_TYPES = ['locality', 'postal_town', 'sublocality_level_1', 'administrative_area_level_3'];

// The first address component of this type, or null.
function findComponent(result, type) {
    var components = result && Array.isArray(result.address_components) ? result.address_components : [];
    return components.find(function(component) {
        return component && Array.isArray(component.types) && component.types.indexOf(type) !== -1;
    }) || null;
}

function longName(component) {
    return clean(component && (component.long_name || component.short_name));
}

// "City, State, Country" of one Google geocoding result, for the public map:
// "Toronto, ON, Canada". Read only from the address components, never from the
// formatted address, which can hold a street or postal code. Parts the result
// doesn't have are left out; '' if it has none.
function labelFromResult(result) {
    var city = CITY_TYPES.reduce(function(found, type) {
        return found || longName(findComponent(result, type));
    }, '');

    var countryComponent = findComponent(result, 'country');
    var country = countries.find(longName(countryComponent)) || longName(countryComponent);

    var stateComponent = findComponent(result, 'administrative_area_level_1');
    var state = states.find(country, stateComponent && stateComponent.short_name) ||
        states.find(country, longName(stateComponent)) || longName(stateComponent);

    // City-states repeat themselves: "Singapore, Singapore", "Berlin, Berlin, Germany".
    if (state === city || state === country) state = '';
    if (city === country) city = '';
    return combine(city, state, country);
}

function combine(city, state, country) {
    return [city, state, country].filter(Boolean).join(', ');
}

// The posted state / province. A country with a list accepts only what is on
// it (by code or full name) and gives the code; other countries keep free text.
//
// fromStateOther exists only on the page without JavaScript, where the
// dropdown can't follow the chosen country. There the dropdown may still hold
// the venue's state, so it says nothing about a country without a list.
function readState(body, country) {
    var state = clean(body.fromState);
    var other = clean(body.fromStateOther);
    if (states.hasList(country)) return states.find(country, other || state);
    if (country && typeof body.fromStateOther === 'string') return other;
    return other || state;
}

// Read the posted location fields for a form whose location mode is
// 'optional' or 'required'. Resolves to { from, error }:
//   from  - "City, State, Country" to geocode, or '' when location was omitted
//   error - null, 'location-required' or 'location-incomplete'
// State / Province and Country are pre-selected from the venue, so without a
// city they never count as an answer.
// A country that isn't one of the dropdown's options is treated as blank.
function readLocation(body, mode) {
    body = body || {};
    var city = clean(body.fromCity);
    var country = clean(body.fromCountry);
    if (!countries.isListed(country)) country = '';
    var state = readState(body, country);

    if (mode === 'required') {
        if (!city || !state || !country) {
            return { from: '', error: 'location-required' };
        }
    } else if (!city) {
        return { from: '', error: null };
    } else if (!state) {
        // A bare city geocodes to whichever town of that name comes first.
        return { from: '', error: 'location-incomplete' };
    }

    return { from: combine(city, state, country), error: null };
}

module.exports = {
    POSTED_FIELDS: ['fromCity', 'fromState', 'fromStateOther', 'fromCountry'],
    MAX_PART_LENGTH: MAX_PART_LENGTH,
    countryFromAddress: countryFromAddress,
    countryFromResult: countryFromResult,
    stateFromAddress: stateFromAddress,
    stateFromResult: stateFromResult,
    labelFromResult: labelFromResult,
    combine: combine,
    readLocation: readLocation
};
