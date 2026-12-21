// "Where did you travel from?" is three fields on the attendee form: City,
// State / Province and Country. They are combined into the single `from`
// string that is geocoded and stored on the record, so existing records and
// the organisers' edit page keep working with one text field.

var MAX_PART_LENGTH = 100;

// Short forms Google puts at the end of a formatted address, spelled the way
// browser autofill (autocomplete="country-name") would fill them in.
var COUNTRY_NAMES = {
    'usa': 'United States',
    'us': 'United States',
    'u.s.': 'United States',
    'u.s.a.': 'United States',
    'uk': 'United Kingdom'
};

function clean(value) {
    return (typeof value === 'string' ? value.trim() : '').slice(0, MAX_PART_LENGTH);
}

function normalizeCountry(name) {
    var text = clean(name);
    return COUNTRY_NAMES[text.toLowerCase()] || text;
}

// Country from a formatted address such as "123 Main St, Asheville, NC 28801, USA".
// Google always ends a formatted address with the country. Used for venues
// saved before the country was stored.
function countryFromAddress(address) {
    if (typeof address !== 'string') return '';
    var parts = address.split(',').map(function(part) { return part.trim(); }).filter(Boolean);
    if (parts.length === 0) return '';
    var last = parts[parts.length - 1];
    // A trailing postal code or number is not a country.
    if (/\d/.test(last)) return '';
    return normalizeCountry(last);
}

// Country from one Google geocoding result: the "country" address component,
// else the end of the formatted address.
function countryFromResult(result) {
    if (!result) return '';
    var components = Array.isArray(result.address_components) ? result.address_components : [];
    for (var i = 0; i < components.length; i++) {
        var component = components[i];
        if (component && Array.isArray(component.types) && component.types.indexOf('country') !== -1) {
            var name = normalizeCountry(component.long_name || component.short_name);
            if (name) return name;
        }
    }
    return countryFromAddress(result.formatted_address);
}

function combine(city, state, country) {
    return [city, state, country].filter(Boolean).join(', ');
}

// Read the posted location fields for a form whose location mode is
// 'optional' or 'required'. Resolves to { from, error }:
//   from  - "City, State, Country" to geocode, or '' when location was omitted
//   error - null, 'location-required' or 'location-incomplete'
// Country is pre-filled from the venue, so it alone never counts as an answer.
function readLocation(body, mode) {
    body = body || {};
    var city = clean(body.fromCity);
    var state = clean(body.fromState);
    var country = clean(body.fromCountry);

    if (mode === 'required') {
        if (!city || !state || !country) {
            return { from: '', error: 'location-required' };
        }
    } else if (!city && !state) {
        return { from: '', error: null };
    } else if (!city || !state) {
        // A bare city geocodes to whichever town of that name comes first.
        return { from: '', error: 'location-incomplete' };
    }

    return { from: combine(city, state, country), error: null };
}

module.exports = {
    POSTED_FIELDS: ['fromCity', 'fromState', 'fromCountry'],
    MAX_PART_LENGTH: MAX_PART_LENGTH,
    normalizeCountry: normalizeCountry,
    countryFromAddress: countryFromAddress,
    countryFromResult: countryFromResult,
    combine: combine,
    readLocation: readLocation
};
