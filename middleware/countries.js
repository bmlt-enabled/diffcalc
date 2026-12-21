// The countries offered by the attendee form's Country dropdown, spelled the
// way the Geo API (Google) names them in English: the chosen name becomes the
// end of the "City, State, Country" text that is geocoded and stored.

var COUNTRIES = [
    'Afghanistan', 'Åland Islands', 'Albania', 'Algeria', 'American Samoa',
    'Andorra', 'Angola', 'Anguilla', 'Antarctica', 'Antigua and Barbuda',
    'Argentina', 'Armenia', 'Aruba', 'Australia', 'Austria', 'Azerbaijan',
    'Bahamas', 'Bahrain', 'Bangladesh', 'Barbados', 'Belarus', 'Belgium',
    'Belize', 'Benin', 'Bermuda', 'Bhutan', 'Bolivia',
    'Bosnia and Herzegovina', 'Botswana', 'Brazil',
    'British Indian Ocean Territory', 'British Virgin Islands', 'Brunei',
    'Bulgaria', 'Burkina Faso', 'Burundi',
    'Cambodia', 'Cameroon', 'Canada', 'Cape Verde', 'Caribbean Netherlands',
    'Cayman Islands', 'Central African Republic', 'Chad', 'Chile', 'China',
    'Christmas Island', 'Cocos (Keeling) Islands', 'Colombia', 'Comoros',
    'Cook Islands', 'Costa Rica', 'Côte d\'Ivoire', 'Croatia', 'Cuba',
    'Curaçao', 'Cyprus', 'Czechia',
    'Democratic Republic of the Congo', 'Denmark', 'Djibouti', 'Dominica',
    'Dominican Republic',
    'Ecuador', 'Egypt', 'El Salvador', 'Equatorial Guinea', 'Eritrea',
    'Estonia', 'Eswatini', 'Ethiopia',
    'Falkland Islands', 'Faroe Islands', 'Fiji', 'Finland', 'France',
    'French Guiana', 'French Polynesia',
    'Gabon', 'Gambia', 'Georgia', 'Germany', 'Ghana', 'Gibraltar', 'Greece',
    'Greenland', 'Grenada', 'Guadeloupe', 'Guam', 'Guatemala', 'Guernsey',
    'Guinea', 'Guinea-Bissau', 'Guyana',
    'Haiti', 'Honduras', 'Hong Kong', 'Hungary',
    'Iceland', 'India', 'Indonesia', 'Iran', 'Iraq', 'Ireland',
    'Isle of Man', 'Israel', 'Italy',
    'Jamaica', 'Japan', 'Jersey', 'Jordan',
    'Kazakhstan', 'Kenya', 'Kiribati', 'Kosovo', 'Kuwait', 'Kyrgyzstan',
    'Laos', 'Latvia', 'Lebanon', 'Lesotho', 'Liberia', 'Libya',
    'Liechtenstein', 'Lithuania', 'Luxembourg',
    'Macao', 'Madagascar', 'Malawi', 'Malaysia', 'Maldives', 'Mali', 'Malta',
    'Marshall Islands', 'Martinique', 'Mauritania', 'Mauritius', 'Mayotte',
    'Mexico', 'Micronesia', 'Moldova', 'Monaco', 'Mongolia', 'Montenegro',
    'Montserrat', 'Morocco', 'Mozambique', 'Myanmar (Burma)',
    'Namibia', 'Nauru', 'Nepal', 'Netherlands', 'New Caledonia',
    'New Zealand', 'Nicaragua', 'Niger', 'Nigeria', 'Niue', 'Norfolk Island',
    'North Korea', 'North Macedonia', 'Northern Mariana Islands', 'Norway',
    'Oman',
    'Pakistan', 'Palau', 'Palestine', 'Panama', 'Papua New Guinea',
    'Paraguay', 'Peru', 'Philippines', 'Pitcairn Islands', 'Poland',
    'Portugal', 'Puerto Rico',
    'Qatar',
    'Republic of the Congo', 'Réunion', 'Romania', 'Russia', 'Rwanda',
    'Saint Barthélemy', 'Saint Helena', 'Saint Kitts and Nevis',
    'Saint Lucia', 'Saint Martin', 'Saint Pierre and Miquelon',
    'Saint Vincent and the Grenadines', 'Samoa', 'San Marino',
    'São Tomé and Príncipe', 'Saudi Arabia', 'Senegal', 'Serbia',
    'Seychelles', 'Sierra Leone', 'Singapore', 'Sint Maarten', 'Slovakia',
    'Slovenia', 'Solomon Islands', 'Somalia', 'South Africa', 'South Korea',
    'South Sudan', 'Spain', 'Sri Lanka', 'Sudan', 'Suriname',
    'Svalbard and Jan Mayen', 'Sweden', 'Switzerland', 'Syria',
    'Taiwan', 'Tajikistan', 'Tanzania', 'Thailand', 'Timor-Leste', 'Togo',
    'Tokelau', 'Tonga', 'Trinidad and Tobago', 'Tunisia', 'Türkiye',
    'Turkmenistan', 'Turks and Caicos Islands', 'Tuvalu',
    'U.S. Virgin Islands', 'Uganda', 'Ukraine', 'United Arab Emirates',
    'United Kingdom', 'United States', 'Uruguay', 'Uzbekistan',
    'Vanuatu', 'Vatican City', 'Venezuela', 'Vietnam',
    'Wallis and Futuna', 'Western Sahara',
    'Yemen',
    'Zambia', 'Zimbabwe'
];

// Other names a geocoder may use for a listed country.
var ALIASES = {
    'US': 'United States',
    'USA': 'United States',
    'U.S.': 'United States',
    'U.S.A.': 'United States',
    'United States of America': 'United States',
    'UK': 'United Kingdom',
    'UAE': 'United Arab Emirates',
    'Burma': 'Myanmar (Burma)',
    'Myanmar': 'Myanmar (Burma)',
    'Cabo Verde': 'Cape Verde',
    'Congo - Brazzaville': 'Republic of the Congo',
    'Congo - Kinshasa': 'Democratic Republic of the Congo',
    'Czech Republic': 'Czechia',
    'Falkland Islands (Islas Malvinas)': 'Falkland Islands',
    'Federated States of Micronesia': 'Micronesia',
    'Holy See': 'Vatican City',
    'Ivory Coast': 'Côte d\'Ivoire',
    'Macau': 'Macao',
    'Macedonia (FYROM)': 'North Macedonia',
    'Swaziland': 'Eswatini',
    'Turkey': 'Türkiye'
};

// Common neighbours, listed right after the venue's own country.
var NEIGHBOURS = {
    'United States': ['Canada', 'Mexico'],
    'Canada': ['United States'],
    'Mexico': ['United States'],
    'United Kingdom': ['Ireland'],
    'Ireland': ['United Kingdom'],
    'Australia': ['New Zealand'],
    'New Zealand': ['Australia']
};

// Spelling differences that don't matter: case, accents, "The Bahamas",
// "St. Lucia", "Trinidad & Tobago", curly apostrophes.
function fold(name) {
    return name.normalize('NFD').replace(/[\u0300-\u036f]/g, '')
        .toLowerCase()
        .replace(/\u2019/g, '\'')
        .replace(/&/g, 'and')
        .replace(/\s+/g, ' ')
        .trim()
        .replace(/^the /, '')
        .replace(/^st\.? /, 'saint ');
}

var byFoldedName = new Map();
COUNTRIES.forEach(function(name) { byFoldedName.set(fold(name), name); });
Object.keys(ALIASES).forEach(function(alias) { byFoldedName.set(fold(alias), ALIASES[alias]); });

// The listed country a geocoder's name refers to, or '' if there is none.
function find(name) {
    return (typeof name === 'string' && byFoldedName.get(fold(name))) || '';
}

// Whether this is exactly one of the dropdown's values.
function isListed(name) {
    return COUNTRIES.indexOf(name) !== -1;
}

// What the dropdown shows for a venue in this country:
//   selected - the venue's country, or '' when unknown or not on the list
//   nearby   - the venue's country and its common neighbours, for the top
//   all      - every country, alphabetically
function choices(venueCountry) {
    var selected = find(venueCountry);
    return {
        selected: selected,
        nearby: selected ? [selected].concat(NEIGHBOURS[selected] || []) : [],
        all: COUNTRIES
    };
}

module.exports = {
    COUNTRIES: COUNTRIES,
    ALIASES: ALIASES,
    NEIGHBOURS: NEIGHBOURS,
    fold: fold,
    find: find,
    isListed: isListed,
    choices: choices
};
