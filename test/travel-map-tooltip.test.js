var test = require('node:test');
var assert = require('node:assert/strict');
var tooltip = require('../public/javascripts/travel-map');

var FRAME = { width: 360, height: 225 };
var TIP = { width: 200, height: 40 };

test('the tooltip is centered above its dot', function() {
    assert.deepEqual(tooltip.position({ x: 180, y: 120, r: 6 }, TIP, FRAME), { left: 80, top: 66 });
});

test('the tooltip stays inside the frame for dots near any edge', function() {
    [[2, 2], [358, 2], [2, 223], [358, 223], [180, 2], [180, 223]].forEach(function(p) {
        var at = tooltip.position({ x: p[0], y: p[1], r: 6 }, TIP, FRAME);
        assert.ok(at.left >= 0 && at.left + TIP.width <= FRAME.width, 'x at ' + p);
        assert.ok(at.top >= 0 && at.top + TIP.height <= FRAME.height, 'y at ' + p);
    });
    assert.ok(tooltip.position({ x: 180, y: 20, r: 6 }, TIP, FRAME).top > 26, 'below a dot at the top');
});

test('a tap finds the closest dot within reach', function() {
    var dots = [{ x: 100, y: 100, r: 5 }, { x: 130, y: 100, r: 5 }];
    assert.equal(tooltip.nearest(dots, 112, 100, 24), 0);
    assert.equal(tooltip.nearest(dots, 120, 100, 24), 1);
    assert.equal(tooltip.nearest(dots, 100, 140, 24), -1);
    assert.equal(tooltip.nearest([], 0, 0, 24), -1);
});
