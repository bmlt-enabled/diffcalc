// "Where did you travel from?" is three fields on the attendee form: City,
// State / Province and Country. They are combined into the single `from`
// string that is geocoded and stored on the record, so existing records and
// the organisers' edit page keep working with one text field.

var countries = require('./countries');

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

function combine(city, state, country) {
    return [city, state, country].filter(Boolean).join(', ');
}

// Read the posted location fields for a form whose location mode is
// 'optional' or 'required'. Resolves to { from, error }:
//   from  - "City, State, Country" to geocode, or '' when location was omitted
//   error - null, 'location-required' or 'location-incomplete'
// Country is pre-selected from the venue, so it alone never counts as an answer.
// A country that isn't one of the dropdown's options is treated as blank.
function readLocation(body, mode) {
    body = body || {};
    var city = clean(body.fromCity);
    var state = clean(body.fromState);
    var country = clean(body.fromCountry);
    if (!countries.isListed(country)) country = '';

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
    countryFromAddress: countryFromAddress,
    countryFromResult: countryFromResult,
    combine: combine,
    readLocation: readLocation
};
