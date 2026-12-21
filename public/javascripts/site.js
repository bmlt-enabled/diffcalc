// Native `required` already blocks empty fields; this also rejects
// whitespace-only names, which the server would otherwise trim to "",
// clean dates that don't exist (Feb 31) or are in the future, and a city
// without its state / province (a bare city geocodes to the wrong town).
document.addEventListener('DOMContentLoaded', function() {
    var form = document.getElementById('cleantime-form');
    if (!form) {
        return;
    }

    var fields = [
        { id: 'FirstName', label: 'First name' },
        { id: 'LastName', label: 'Last initial' }
    ];

    // Traveled from: City, State / Province, Country. In 'required' mode all
    // three must be filled in; in 'optional' mode a city needs its State /
    // Province, and those two alone (pre-selected from the venue) are no answer.
    var travel = document.getElementById('travel-from');
    var locationMode = travel ? travel.getAttribute('data-location-mode') : 'off';
    var city = document.getElementById('FromCity');
    var state = document.getElementById('FromState');
    var country = document.getElementById('FromCountry');

    if (travel && city && state && country) {
        travel.addEventListener('input', function() {
            [city, state, country].forEach(function(input) { input.setCustomValidity(''); });
        });

        // State / Province is a dropdown for countries with a known list and
        // free text for the rest, so it is rebuilt when the country changes.
        var stateLists = JSON.parse(travel.getAttribute('data-states'));
        var shownList = state.tagName === 'SELECT' ? listFor(country.querySelector('option[selected]')) : null;

        state.required = locationMode === 'required';
        country.addEventListener('change', syncState);
        // Reload and Back can restore another country than the page came with.
        window.addEventListener('pageshow', syncState);
        syncState();
    }

    function listFor(source) {
        var name = source ? source.value : '';
        return Object.prototype.hasOwnProperty.call(stateLists, name) ? stateLists[name] : null;
    }

    function syncState() {
        var list = listFor(country);
        if (list === shownList) {
            return;
        }

        // Typed or autofilled before the country: "NJ" and "New Jersey" both
        // carry over to the dropdown. A state of another country is cleared.
        var typed = shownList ? '' : state.value.trim().toLowerCase();
        var next = document.createElement(list ? 'select' : 'input');
        next.id = state.id;
        next.name = state.name;
        next.required = state.required;
        next.setAttribute('autocomplete', 'address-level1');
        if (list) {
            next.add(new Option('Choose a state / province', ''));
            list.forEach(function(item) {
                var match = typed !== '' && (typed === item.code.toLowerCase() || typed === item.name.toLowerCase());
                next.add(new Option(item.name, item.code, match, match));
            });
        } else {
            next.type = 'text';
            next.className = 'input';
            next.maxLength = 100;
            next.setAttribute('autocapitalize', 'words');
        }
        state.parentNode.classList.toggle('select', !!list);
        state.replaceWith(next);
        state = next;
        shownList = list;
    }

    // The first location input that needs fixing, with its message, or null.
    function locationError() {
        if (!travel || !city || !state || !country) {
            return null;
        }
        var parts = [
            { input: city, label: 'City' },
            { input: state, label: 'State / Province' },
            { input: country, label: 'Country' }
        ];
        if (locationMode === 'required') {
            for (var i = 0; i < parts.length; i++) {
                if (parts[i].input.value.trim() === '') {
                    return { input: parts[i].input, message: parts[i].label + ' is blank.' };
                }
            }
            return null;
        }
        var hasCity = city.value.trim() !== '';
        var hasState = state.value.trim() !== '';
        if (hasCity && !hasState) {
            return { input: state, message: 'Please add the state or province for ' + city.value.trim() + '.' };
        }
        return null;
    }

    fields.forEach(function(field) {
        var input = document.getElementById(field.id);
        input.addEventListener('input', function() {
            input.setCustomValidity('');
        });
    });

    var month = document.getElementById('month');
    var day = document.getElementById('day');
    var year = document.getElementById('year');

    [month, day, year].forEach(function(select) {
        select.addEventListener('change', function() {
            day.setCustomValidity('');
        });
    });

    function dateError() {
        var y = parseInt(year.value, 10);
        var m = parseInt(month.value, 10) - 1;
        var d = parseInt(day.value, 10);
        var date = new Date(y, m, d);

        if (date.getFullYear() !== y || date.getMonth() !== m || date.getDate() !== d) {
            return 'Clean date is not a real date.';
        }

        var today = new Date();
        today.setHours(0, 0, 0, 0);
        if (date > today) {
            return 'Clean date cannot be in the future.';
        }

        return '';
    }

    form.addEventListener('submit', function(event) {
        for (var i = 0; i < fields.length; i++) {
            var input = document.getElementById(fields[i].id);
            if (input.value.trim() === '') {
                input.setCustomValidity(fields[i].label + ' is blank.');
                input.reportValidity();
                event.preventDefault();
                return;
            }
        }

        var place = locationError();
        if (place) {
            place.input.setCustomValidity(place.message);
            place.input.reportValidity();
            event.preventDefault();
            return;
        }

        var message = dateError();
        if (message) {
            day.setCustomValidity(message);
            day.reportValidity();
            event.preventDefault();
        }
    });
});
