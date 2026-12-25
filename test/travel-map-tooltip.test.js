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

// Just enough of a page for init: dots as { x, label? }, 5px in radius.
function page(dots) {
    var listeners = {};
    var tip = { hidden: true, style: {}, getBoundingClientRect: function() { return TIP; } };
    var circles = dots.map(function(dot) {
        var place = dot.label && {
            getAttribute: function() { return dot.label; },
            querySelector: function() { return circle; }
        };
        var circle = {
            closest: function() { return place || null; },
            getBoundingClientRect: function() { return { left: dot.x - 5, top: 95, width: 10, height: 10 }; }
        };
        if (place) place.closest = circle.closest;
        return circle;
    });
    var frame = {
        querySelectorAll: function(selector) {
            return selector === '.travel-map__dot' ? circles : circles.map(function(c) { return c.closest(); }).filter(Boolean);
        },
        getBoundingClientRect: function() { return { left: 0, top: 0, width: FRAME.width, height: FRAME.height }; },
        addEventListener: function(type, listener) { listeners[type] = listener; }
    };
    global.window = { addEventListener: function() {} };
    tooltip.init({
        getElementById: function(id) { return id === 'travel-map' ? frame : tip; },
        addEventListener: function() {}
    });
    return {
        tip: tip,
        tap: function(x, target) { listeners.click({ clientX: x, clientY: 100, target: target || {} }); },
        circles: circles
    };
}

test('a tap on a dot without a label never shows its neighbour\'s place', function() {
    var map = page([{ x: 100, label: 'Toronto, ON, Canada' }, { x: 120 }]);
    map.tap(120, map.circles[1]);
    assert.equal(map.tip.hidden, true);
    map.tap(90);
    assert.equal(map.tip.hidden, false);
    assert.equal(map.tip.textContent, 'Toronto, ON, Canada');
});
