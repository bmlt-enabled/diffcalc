// The clean date limits in the browser script, with a minimal stand-in for
// the page: only the parts of the DOM that clean-date.js touches.
var test = require('node:test');
var assert = require('node:assert/strict');
var CleanDate = require('../public/javascripts/clean-date');

function makeSelect(values, selected) {
    var select = {
        listeners: [],
        options: values.map(function(v) { return { value: String(v), disabled: false, defaultSelected: v === selected }; }),
        selectedIndex: values.indexOf(selected),
        ownerDocument: { createElement: function() { return { disabled: false, defaultSelected: false }; } },
        remove: function(i) { this.options.splice(i, 1); this.selectedIndex = Math.max(0, this.selectedIndex - 1); },
        add: function(option, i) { this.options.splice(i, 0, option); this.selectedIndex++; },
        addEventListener: function(type, fn) { this.listeners.push(fn); },
        get value() { return this.options[this.selectedIndex].value; },
        set value(v) { this.selectedIndex = this.options.findIndex(function(o) { return o.value === v; }); },
        choose: function(v) { this.value = String(v); this.listeners.forEach(function(fn) { fn(); }); }
    };
    return select;
}

function range(from, to) {
    var out = [];
    for (var i = from; i <= to; i++) out.push(i);
    return out;
}

// server: what the server rendered as selected, and its latest year.
function page(server, attributes) {
    var els = {
        month: makeSelect(range(1, 12), server[1]),
        day: makeSelect(range(1, 31), server[2]),
        year: makeSelect(range(1953, server[3] || server[0]).reverse(), server[0]),
        'local-date': { value: '', form: { addEventListener: function() {} } },
        'clean-date': {
            hasAttribute: function(name) { return name in attributes; },
            getAttribute: function(name) { return name in attributes ? attributes[name] : null; }
        }
    };
    return {
        els: els,
        init: function() {
            CleanDate.init({ getElementById: function(id) { return els[id]; } }, { addEventListener: function() {} });
            return this;
        },
        date: function() { return [els.year.value, els.month.value, els.day.value].join('-'); },
        last: function(id) {
            return Math.max.apply(null, els[id].options.filter(function(o) { return !o.disabled; })
                .map(function(o) { return Number(o.value); }));
        }
    };
}

var START = { 'data-start-today': '' };

// The visitor's local clock (no Z: local time).
function at(t, local) {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(local) });
}

test('starts on the local today and offers nothing later', function(t) {
    at(t, '2026-12-22T21:00:00');
    var p = page([2026, 12, 23], START).init(); // server already on the 23rd
    assert.equal(p.date(), '2026-12-22');
    assert.equal(p.last('day'), 22);
    assert.equal(p.els['local-date'].value, '2026-12-22');

    p.els.year.choose(1999);
    assert.equal(p.last('month'), 12);
    assert.equal(p.last('day'), 31);
    p.els.day.choose(31);
    p.els.year.choose(2026);
    assert.equal(p.date(), '2026-12-22');
});

test('later months of the current year are not offered', function(t) {
    at(t, '2027-03-05T10:00:00');
    var p = page([2027, 3, 5], START).init();
    assert.equal(p.last('month'), 3);
    p.els.month.choose(2);
    assert.equal(p.last('day'), 31);
    p.els.year.choose(2020);
    p.els.month.choose(11);
    p.els.day.choose(4);
    p.els.year.choose(2027);
    assert.equal(p.date(), '2027-3-4');
});

test('visitor already in the new year while the server is not', function(t) {
    at(t, '2027-01-01T08:00:00');
    var p = page([2026, 12, 31], START).init();
    assert.equal(p.date(), '2027-1-1');
    assert.equal(p.last('year'), 2027);
    assert.equal(p.last('month'), 1);
    assert.equal(p.last('day'), 1);
});

test('visitor still in the old year while the server is not', function(t) {
    at(t, '2026-12-31T20:00:00');
    var p = page([2027, 1, 1], START).init();
    assert.equal(p.date(), '2026-12-31');
    assert.equal(p.last('year'), 2026);
});

test('February 29 is offered on the day itself', function(t) {
    at(t, '2028-02-29T09:00:00');
    var p = page([2028, 2, 28], START).init();
    assert.equal(p.date(), '2028-2-29');
    assert.equal(p.last('day'), 29);
});

test('a choice the browser restored is kept', function(t) {
    at(t, '2026-12-22T10:00:00');
    var p = page([2026, 12, 22], START);
    p.els.year.value = '2010';
    p.els.month.value = '3';
    p.init();
    assert.equal(p.date(), '2010-3-22');
});

test('edit page keeps the saved date, with the same limit', function(t) {
    at(t, '2026-12-22T10:00:00');
    var p = page([2015, 6, 30, 2026], { 'data-saved-date': '2015-06-30' }).init();
    assert.equal(p.date(), '2015-6-30');
    p.els.year.choose(2026);
    p.els.month.choose(12);
    assert.equal(p.date(), '2026-12-22');
});

test('edit page keeps a saved date from a visitor who was a day ahead', function(t) {
    at(t, '2026-12-31T20:00:00');
    var p = page([2027, 1, 1], { 'data-saved-date': '2027-01-01' }).init();
    assert.equal(p.date(), '2027-1-1');
    assert.equal(p.last('month'), 1);
    assert.equal(p.last('day'), 1);
    assert.equal(p.els['local-date'].value, '2026-12-31');
});
