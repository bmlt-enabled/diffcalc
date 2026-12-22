var test = require('node:test');
var assert = require('node:assert/strict');
var calculator = require('../middleware/calculator');

test('distanceMiles: NYC to LA is about 2,445 miles', function() {
    var miles = calculator.distanceMiles(40.7128, -74.0060, 34.0522, -118.2437);
    // 2,445.6 by haversine with a 3,958.8 mi mean Earth radius
    assert.ok(Math.abs(miles - 2445) < 5, 'got ' + miles);
});

test('distanceMiles: same point is zero', function() {
    assert.equal(calculator.distanceMiles(35.5951, -82.5515, 35.5951, -82.5515), 0);
});

test('distanceMiles: symmetric', function() {
    var a = calculator.distanceMiles(51.5074, -0.1278, 48.8566, 2.3522);
    var b = calculator.distanceMiles(48.8566, 2.3522, 51.5074, -0.1278);
    assert.ok(Math.abs(a - b) < 1e-9);
    assert.equal(Math.round(a), 213); // London to Paris
});

function record(fields) {
    return JSON.stringify(Object.assign({ year: '2020', month: '1', day: '1' }, fields));
}

test('grandTotal: sums miles, counts travelers, tracks farthest', function() {
    var total = calculator.grandTotal({
        a: record({ miles: 412 }),
        b: record({ miles: 2445 }),
        c: record({}),
        d: record({ miles: '999' }) // posted strings are not distances
    });
    assert.equal(total.totalMiles, 2857);
    assert.equal(total.travelerCount, 2);
    assert.equal(total.farthestMiles, 2445);
});

test('grandTotal: no distances means zero travelers', function() {
    var total = calculator.grandTotal({ a: record({}) });
    assert.equal(total.totalMiles, 0);
    assert.equal(total.travelerCount, 0);
    assert.equal(total.farthestMiles, 0);

    var empty = calculator.grandTotal(null);
    assert.equal(empty.travelerCount, 0);
});

function serverAt(t, local) {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(local) });
}

function todayFor(localDate) {
    return calculator.today(localDate).format('YYYY-MM-DD');
}

test('today: a local date within one day of the server\'s is used', function(t) {
    serverAt(t, '2026-12-31T23:30:00');
    assert.equal(todayFor('2027-01-01'), '2027-01-01');
    assert.equal(todayFor('2026-12-31'), '2026-12-31');
    assert.equal(todayFor('2026-12-30'), '2026-12-30');
});

test('today: missing, malformed or out-of-range falls back to the server\'s date', function(t) {
    serverAt(t, '2027-02-28T00:30:00');
    [undefined, '', 'tomorrow', '2027-2-28', '2027-02-29', '2027-03-02', '2027-02-26', '2027-03-01T00:00', ['2027-03-01'], {}]
        .forEach(function(value) {
            assert.equal(todayFor(value), '2027-02-28', JSON.stringify(value));
        });
});

test('calculate: counts to the visitor\'s today', function(t) {
    serverAt(t, '2026-12-31T23:30:00');
    var ahead = calculator.today('2027-01-01');
    assert.deepEqual(calculator.calculate(2027, 1, 1, ahead), { years: 0, months: 0, days: 0, totalDays: 0 });
    assert.deepEqual(calculator.calculate(2026, 12, 31, ahead), { years: 0, months: 0, days: 1, totalDays: 1 });
    assert.deepEqual(calculator.calculate(2026, 1, 1, ahead), { years: 1, months: 0, days: 0, totalDays: 365 });
    assert.equal(calculator.calculate(2027, 1, 1), null);
    assert.equal(calculator.calculate(2026, 12, 31, calculator.today('2026-12-30')), null);
});

test('calculate: February 29 for a visitor ahead of the server', function(t) {
    serverAt(t, '2028-02-28T23:30:00');
    var ahead = calculator.today('2028-02-29');
    assert.equal(calculator.calculate(2028, 2, 29, ahead).totalDays, 0);
    assert.equal(calculator.calculate(2024, 2, 29, ahead).years, 4);
    assert.equal(calculator.calculate(2028, 2, 29), null);
});
