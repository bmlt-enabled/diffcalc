// Live, client-side quick search for the "Submitted records" table on the
// organizer configuration page. Each row carries the text it can be found by
// in a data-search attribute (rendered server-side from the visible fields);
// the filter hides rows whose text doesn't contain the query.
(function(root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.RecordsFilter = api;
    }
    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', function() {
            api.init(document);
        });
    }
}(this, function() {
    // Case-insensitive, whitespace-collapsed form used on both sides of a match.
    function normalize(text) {
        return String(text == null ? '' : text).replace(/\s+/g, ' ').trim().toLowerCase();
    }

    // An empty query matches everything; otherwise a plain substring match.
    function matches(haystack, query) {
        var q = normalize(query);
        return q === '' || normalize(haystack).indexOf(q) !== -1;
    }

    function countLabel(visible, total, filtering) {
        if (filtering) {
            return visible + ' of ' + total + ' record(s)';
        }
        return total + ' record(s)';
    }

    // Shows/hides each row (anything with dataset.search and hidden) and
    // returns how many stayed visible.
    function filterRows(rows, query) {
        var visible = 0;
        for (var i = 0; i < rows.length; i++) {
            var show = matches(rows[i].dataset.search, query);
            rows[i].hidden = !show;
            if (show) {
                visible++;
            }
        }
        return visible;
    }

    function init(doc) {
        var input = doc.getElementById('records-search');
        var table = doc.getElementById('records-table');
        if (!input || !table) {
            return;
        }

        var count = doc.getElementById('records-count');
        var empty = doc.getElementById('records-empty');
        var rows = table.querySelectorAll('tbody tr');
        var wrap = table.closest('.table-wrap') || table;

        function apply() {
            var filtering = normalize(input.value) !== '';
            var visible = filterRows(rows, input.value);
            if (count) {
                count.textContent = countLabel(visible, rows.length, filtering);
            }
            if (empty) {
                empty.hidden = visible !== 0;
            }
            wrap.hidden = visible === 0;
        }

        input.addEventListener('input', apply);
        // The native clear button fires "search"; so does Enter.
        input.addEventListener('search', apply);
        input.addEventListener('keydown', function(event) {
            if (event.key === 'Escape' && input.value !== '') {
                input.value = '';
                apply();
            }
        });

        // A browser may restore the query on back/forward navigation.
        if (input.value) {
            apply();
        }
    }

    return {
        normalize: normalize,
        matches: matches,
        countLabel: countLabel,
        filterRows: filterRows,
        init: init
    };
}));
