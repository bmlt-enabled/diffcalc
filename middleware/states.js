// States and provinces for the countries whose State / Province field is a
// dropdown on the attendee form. The code is what gets posted, geocoded and
// stored ("Paramus, NJ, United States"); the name is the label. Every other
// country keeps free text.

var countries = require('./countries');

var STATES = {
    'United States': {
        AL: 'Alabama', AK: 'Alaska', AZ: 'Arizona', AR: 'Arkansas',
        CA: 'California', CO: 'Colorado', CT: 'Connecticut', DE: 'Delaware',
        DC: 'District of Columbia', FL: 'Florida', GA: 'Georgia',
        HI: 'Hawaii', ID: 'Idaho', IL: 'Illinois', IN: 'Indiana', IA: 'Iowa',
        KS: 'Kansas', KY: 'Kentucky', LA: 'Louisiana', ME: 'Maine',
        MD: 'Maryland', MA: 'Massachusetts', MI: 'Michigan', MN: 'Minnesota',
        MS: 'Mississippi', MO: 'Missouri', MT: 'Montana', NE: 'Nebraska',
        NV: 'Nevada', NH: 'New Hampshire', NJ: 'New Jersey', NM: 'New Mexico',
        NY: 'New York', NC: 'North Carolina', ND: 'North Dakota', OH: 'Ohio',
        OK: 'Oklahoma', OR: 'Oregon', PA: 'Pennsylvania', RI: 'Rhode Island',
        SC: 'South Carolina', SD: 'South Dakota', TN: 'Tennessee',
        TX: 'Texas', UT: 'Utah', VT: 'Vermont', VA: 'Virginia',
        WA: 'Washington', WV: 'West Virginia', WI: 'Wisconsin', WY: 'Wyoming'
    },
    'Canada': {
        AB: 'Alberta', BC: 'British Columbia', MB: 'Manitoba',
        NB: 'New Brunswick', NL: 'Newfoundland and Labrador',
        NT: 'Northwest Territories', NS: 'Nova Scotia', NU: 'Nunavut',
        ON: 'Ontario', PE: 'Prince Edward Island', QC: 'Quebec',
        SK: 'Saskatchewan', YT: 'Yukon'
    }
};

// Each country's list as [{ code, name }], alphabetical by name.
var LISTS = {};
// Country -> Map of folded code or name -> code.
var lookups = new Map();

// Case, accents ("Québec") and dots ("N.J.") don't matter.
function fold(text) {
    return countries.fold(text).replace(/\./g, '');
}

Object.keys(STATES).forEach(function(country) {
    var lookup = new Map();
    LISTS[country] = Object.keys(STATES[country]).map(function(code) {
        var name = STATES[country][code];
        lookup.set(fold(code), code);
        lookup.set(fold(name), code);
        return { code: code, name: name };
    });
    lookups.set(country, lookup);
});

// Whether this country's State / Province is a dropdown.
function hasList(country) {
    return lookups.has(country);
}

// The code for a state / province given by code or full name, or '' if it
// isn't on that country's list (or the country has none).
function find(country, text) {
    var lookup = lookups.get(country);
    return (lookup && typeof text === 'string' && lookup.get(fold(text))) || '';
}

// What the form shows for a venue in this country and state:
//   options  - the dropdown's choices, or null for a free text field
//   selected - the venue's state / province code, or ''
//   lists    - every country's choices, for switching in the browser
function choices(venueCountry, venueState) {
    return {
        options: hasList(venueCountry) ? LISTS[venueCountry] : null,
        selected: find(venueCountry, venueState),
        lists: LISTS
    };
}

module.exports = {
    LISTS: LISTS,
    hasList: hasList,
    find: find,
    choices: choices
};
