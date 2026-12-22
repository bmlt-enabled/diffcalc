// Limits the Month / Day / Year dropdowns to today in the visitor's own time
// zone, on the attendee form (which also starts on today) and on the edit page
// (which starts on the saved date). The visitor's date is sent along as
// localDate so the server checks against the same "today".
(function(root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.CleanDate = api;
    }
    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', function() {
            api.init(document, window);
        });
    }
}(this, function() {
    function pad(number, length) {
        return String(number).padStart(length, '0');
    }

    // Local calendar date as { year, month (1-12), day }.
    function localToday(now) {
        return { year: now.getFullYear(), month: now.getMonth() + 1, day: now.getDate() };
    }

    // YYYY-MM-DD, which also sorts in date order.
    function format(date) {
        return pad(date.year, 4) + '-' + pad(date.month, 2) + '-' + pad(date.day, 2);
    }

    function parse(text) {
        var parts = /^(\d{4})-(\d{2})-(\d{2})$/.exec(text || '');
        return parts ? { year: Number(parts[1]), month: Number(parts[2]), day: Number(parts[3]) } : null;
    }

    // The date itself, or the nearest one that isn't after latest. Dates that
    // don't exist (Feb 31) are left alone: submitting reports those.
    function clamp(date, latest) {
        var year = Math.min(date.year, latest.year);
        var month = year === latest.year ? Math.min(date.month, latest.month) : date.month;
        var day = year === latest.year && month === latest.month ? Math.min(date.day, latest.day) : date.day;
        return { year: year, month: month, day: day };
    }

    // Newest year first. The server's list ends at the server's year, which
    // can be one off from the visitor's around New Year.
    function syncYears(select, latestYear) {
        while (select.options.length > 1 && Number(select.options[0].value) > latestYear) {
            select.remove(0);
        }
        for (var year = Number(select.options[0].value) + 1; year <= latestYear; year++) {
            var option = select.ownerDocument.createElement('option');
            option.value = option.textContent = String(year);
            select.add(option, 0);
        }
    }

    // Disabled rather than removed: they stay visible in grey, so it is clear
    // that they exist for earlier years.
    function disableAfter(select, last) {
        Array.prototype.forEach.call(select.options, function(option) {
            option.disabled = Number(option.value) > last;
        });
    }

    function init(doc, win) {
        var fieldset = doc.getElementById('clean-date');
        if (!fieldset) {
            return;
        }
        var month = doc.getElementById('month');
        var day = doc.getElementById('day');
        var year = doc.getElementById('year');
        var localDate = doc.getElementById('local-date');
        var selects = [month, day, year];

        // Edit page only: a saved date the server still accepts although it is
        // after this visitor's today (entered further east).
        var saved = parse(fieldset.getAttribute('data-saved-date'));

        // Still as the server rendered it, so not a choice that the browser
        // restored on reload or Back.
        var untouched = selects.every(function(select) {
            var option = select.options[select.selectedIndex];
            return !!option && option.defaultSelected;
        });
        var startOnToday = fieldset.hasAttribute('data-start-today') && untouched;

        function sync() {
            var today = localToday(new Date());
            var latest = saved && format(saved) > format(today) ? saved : today;
            var chosen = startOnToday ? today : clamp({
                year: Number(year.value), month: Number(month.value), day: Number(day.value)
            }, latest);
            startOnToday = false;

            syncYears(year, latest.year);
            var latestYear = chosen.year === latest.year;
            disableAfter(month, latestYear ? latest.month : 12);
            disableAfter(day, latestYear && chosen.month === latest.month ? latest.day : 31);
            year.value = String(chosen.year);
            month.value = String(chosen.month);
            day.value = String(chosen.day);
            localDate.value = format(today);
        }

        selects.forEach(function(select) { select.addEventListener('change', sync); });
        // Reload and Back can restore other values than the page came with.
        win.addEventListener('pageshow', sync);
        // The page may have been open since yesterday.
        localDate.form.addEventListener('submit', sync);
        sync();
    }

    return { localToday: localToday, format: format, parse: parse, clamp: clamp, init: init };
}));
