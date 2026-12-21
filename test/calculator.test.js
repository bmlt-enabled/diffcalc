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
