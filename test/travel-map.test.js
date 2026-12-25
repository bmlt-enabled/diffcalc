var test = require('node:test');
var assert = require('node:assert/strict');
var travelMap = require('../middleware/travel-map');

var VENUE = { lat: 40.9176, lon: -74.0754 };

function records(list) {
    var data = {};
    list.forEach(function(r, i) {
        data['person' + i] = JSON.stringify(Object.assign({ firstname: 'Zebulon', lastname: 'Q', day: '1', month: '2', year: '2003' }, r));
    });
    return data;
}

function inFrame(map, p) {
    return p.x > 0 && p.x < map.width && p.y > 0 && p.y < map.height;
}

test('originsFrom groups people by rounded place and keeps only their label', function() {
    var origins = travelMap.originsFrom(records([
        { fromLat: 40.9040, fromLon: -74.1185, from: 'Typed text', fromAddress: '1 Main St, Elmwood Park, NJ 07407, USA', fromLabel: 'Elmwood Park, NJ, United States' },
        { fromLat: 40.9041, fromLon: -74.1186 },
        { fromLat: 39.9526, fromLon: -75.1652 },
        { from: 'Nowhere found' }
    ]));
    assert.deepEqual(origins, [
        { lat: 40.9, lon: -74.12, label: 'Elmwood Park, NJ, United States', count: 2 },
        { lat: 39.95, lon: -75.17, label: '', count: 1 }
    ]);
    assert.deepEqual(travelMap.originsFrom(null), []);
});

test('a shared dot takes its most common label, ignoring records without one', function() {
    var here = { fromLat: 40.9040, fromLon: -74.1185 };
    function labelOf(labels) {
        var origins = travelMap.originsFrom(records(labels.map(function(label) {
            return Object.assign({}, here, label ? { fromLabel: label } : {});
        })));
        assert.equal(origins.length, 1);
        assert.equal(origins[0].count, labels.length);
        return origins[0].label;
    }
    assert.equal(labelOf(['A', 'B', 'B']), 'B');
    assert.equal(labelOf([null, null, null, 'A']), 'A');
    assert.equal(labelOf(['B', 'A']), 'B', 'first one on a tie');
    assert.equal(labelOf([null]), '');
});

test('build keeps each dot\'s label and count together', function() {
    var map = travelMap.build([
        { lat: 40.71, lon: -74.01, label: 'New York, NY, United States', count: 1 },
        { lat: 43.65, lon: -79.38, label: 'Toronto, ON, Canada', count: 3 }
    ], VENUE);
    assert.deepEqual(map.dots.map(function(dot) { return [dot.label, dot.count]; }), [
        ['Toronto, ON, Canada', 3], ['New York, NY, United States', 1]
    ]);
});

test('no origins, no map', function() {
    assert.equal(travelMap.build([], VENUE), null);
});

test('a local event zooms to the region; a distant origin zooms out', function() {
    var near = { lat: 40.71, lon: -74.01, count: 1 };
    var far = { lat: -33.87, lon: 151.21, count: 1 };
    function gap(map) {
        var dot = map.dots[0];
        return Math.hypot(dot.x - map.venue.x, dot.y - map.venue.y);
    }
    var local = travelMap.build([near], VENUE);
    var world = travelMap.build([near, far], VENUE);
    assert.ok(gap(local) > 20 * gap(world));
    assert.ok(local.states, 'state lines close up');
    assert.equal(world.states, '', 'no state lines on a world map');
    [local, world].forEach(function(map) {
        assert.ok(map.land);
        map.dots.concat(map.venue).forEach(function(p) { assert.ok(inFrame(map, p)); });
    });
});

test('someone from the venue\'s own town still gets a finite map', function() {
    var map = travelMap.build([{ lat: 40.92, lon: -74.08, count: 4 }], VENUE);
    assert.ok(inFrame(map, map.dots[0]));
    assert.equal(map.venue.x, map.dots[0].x);
    assert.equal(map.venue.lift, map.dots[0].r, 'pin stands on the dot, clear of its number');
    assert.doesNotMatch(map.land + map.states + map.borders, /NaN|Infinity/);
});

test('places on both sides of the date line are shown side by side', function() {
    // Samoa is a little east of Fiji, across the 180th meridian.
    var map = travelMap.build([{ lat: -13.83, lon: -171.76, count: 1 }], { lat: -18.14, lon: 178.44 });
    assert.ok(inFrame(map, map.dots[0]) && inFrame(map, map.venue));
    assert.ok(map.dots[0].x > map.venue.x);
    assert.ok(map.states !== '' || map.land, 'close enough to draw the region');
    assert.ok(map.dots[0].x - map.venue.x > map.width / 2, 'zoomed to the region, not the world');
});

test('extreme latitudes and a full world spread stay in the frame', function() {
    var map = travelMap.build([
        { lat: 78.22, lon: 15.65, count: 1 }, { lat: -54.8, lon: -68.3, count: 1 },
        { lat: 35.68, lon: 139.69, count: 1 }, { lat: 21.31, lon: -157.86, count: 1 }
    ], VENUE);
    map.dots.concat(map.venue).forEach(function(p) { assert.ok(inFrame(map, p)); });
});
