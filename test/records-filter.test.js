var test = require('node:test');
var assert = require('node:assert/strict');
var path = require('node:path');
var ejs = require('ejs');
var filter = require('../public/javascripts/records-filter');

function row(search) {
    return { dataset: { search: search }, hidden: false };
}

test('matches: case-insensitive substring', function() {
    assert.equal(filter.matches('Jane D 3/14/2019 jane@example.org', 'JANE'), true);
    assert.equal(filter.matches('Jane D 3/14/2019 jane@example.org', 'example.org'), true);
    assert.equal(filter.matches('Jane D 3/14/2019 jane@example.org', '3/14'), true);
    assert.equal(filter.matches('Jane D 3/14/2019 jane@example.org', 'bob'), false);
});

test('matches: empty or blank query matches everything', function() {
    assert.equal(filter.matches('Jane D', ''), true);
    assert.equal(filter.matches('Jane D', '   '), true);
    assert.equal(filter.matches(undefined, ''), true);
});

test('matches: collapses and trims whitespace on both sides', function() {
    assert.equal(filter.matches('Jane   D  Asheville', '  jane d '), true);
    assert.equal(filter.matches('Jane D', 'jane  d'), true);
});

test('countLabel: total when idle, "n of total" while filtering', function() {
    assert.equal(filter.countLabel(42, 42, false), '42 record(s)');
    assert.equal(filter.countLabel(3, 42, true), '3 of 42 record(s)');
    assert.equal(filter.countLabel(0, 42, true), '0 of 42 record(s)');
});

test('filterRows: hides non-matching rows and returns the visible count', function() {
    var rows = [row('Jane D 1/2/2020'), row('Bob S 5/6/2010 bob@x.org'), row('Janet K 7/8/2015')];

    assert.equal(filter.filterRows(rows, 'jan'), 2);
    assert.deepEqual(rows.map(function(r) { return r.hidden; }), [false, true, false]);

    assert.equal(filter.filterRows(rows, 'nobody'), 0);
    assert.ok(rows.every(function(r) { return r.hidden; }));

    assert.equal(filter.filterRows(rows, ''), 3);
    assert.ok(rows.every(function(r) { return !r.hidden; }));
});

function renderConfigure(locals) {
    var file = path.join(__dirname, '..', 'views', 'configure.ejs');
    return ejs.renderFile(file, Object.assign({
        hash: 'abc',
        configuration: { title: 'Event' },
        records: [],
        travelEnabled: false,
        venueError: null
    }, locals));
}

var RECORDS = [
    { _key: 'k1', firstname: 'Jane', lastname: 'D', month: '3', day: '14', year: '2019', email: 'jane@example.org',
        from: 'Asheville', fromAddress: 'Asheville, NC, USA', miles: 12 },
    { _key: 'k2', firstname: 'Bob', lastname: 'S', month: '5', day: '6', year: '2010' }
];

test('configure view: search box, count and empty state when records exist', async function() {
    var html = await renderConfigure({ records: RECORDS });

    assert.match(html, /<input[^>]*type="search"[^>]*id="records-search"/);
    assert.match(html, /<label for="records-search"/);
    assert.match(html, /<table class="table" id="records-table">/);
    assert.match(html, /id="records-count"[^>]*>2 record\(s\)</);
    assert.match(html, /<p class="empty" id="records-empty" hidden>No matching records\.<\/p>/);
    assert.match(html, /<script src="\/javascripts\/records-filter\.js" defer><\/script>/);

    assert.match(html, /<tr data-search="Jane D 3\/14\/2019 jane@example\.org">/);
    assert.match(html, /<tr data-search="Bob S 5\/6\/2010 ">/);
});

test('configure view: location is searchable only when travel is enabled', async function() {
    var html = await renderConfigure({ records: RECORDS, travelEnabled: true });
    assert.match(html, /<tr data-search="Jane D 3\/14\/2019 jane@example\.org Asheville Asheville, NC, USA">/);
    assert.match(html, /placeholder="Search by name, date, email, or location"/);
});

test('configure view: search text is HTML-escaped', async function() {
    var html = await renderConfigure({ records: [
        { _key: 'k3', firstname: '"><script>', lastname: 'X', month: '1', day: '1', year: '2020' }
    ] });
    assert.doesNotMatch(html, /data-search="">/);
    assert.match(html, /data-search="&#34;&gt;&lt;script&gt; X 1\/1\/2020 "/);
});

test('configure view: no search box without records', async function() {
    var html = await renderConfigure({ records: [] });
    assert.doesNotMatch(html, /records-search"/);
    assert.match(html, /No records submitted yet\./);
});

test('init: typing filters rows, updates the count and toggles the empty state', function() {
    var listeners = {};
    var input = {
        value: '',
        addEventListener: function(type, fn) { listeners[type] = fn; }
    };
    var rows = [row('Jane D 1/2/2020'), row('Bob S 5/6/2010')];
    var wrap = { hidden: false };
    var table = {
        querySelectorAll: function() { return rows; },
        closest: function() { return wrap; }
    };
    var count = { textContent: '2 record(s)' };
    var empty = { hidden: true };
    var elements = { 'records-search': input, 'records-table': table, 'records-count': count, 'records-empty': empty };
    filter.init({ getElementById: function(id) { return elements[id] || null; } });

    input.value = 'bob';
    listeners.input();
    assert.equal(count.textContent, '1 of 2 record(s)');
    assert.deepEqual(rows.map(function(r) { return r.hidden; }), [true, false]);
    assert.equal(empty.hidden, true);
    assert.equal(wrap.hidden, false);

    input.value = 'zzz';
    listeners.input();
    assert.equal(count.textContent, '0 of 2 record(s)');
    assert.equal(empty.hidden, false);
    assert.equal(wrap.hidden, true);

    listeners.keydown({ key: 'Escape' });
    assert.equal(input.value, '');
    assert.equal(count.textContent, '2 record(s)');
    assert.ok(rows.every(function(r) { return !r.hidden; }));
    assert.equal(empty.hidden, true);
    assert.equal(wrap.hidden, false);
});

test('init: does nothing when the page has no records table', function() {
    filter.init({ getElementById: function() { return null; } });
});
