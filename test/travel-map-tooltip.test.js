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

// Just enough of a page for init, with the elements nested as in the view:
// place (only with a label) > mark > dot. dots are { x, r, label? }.
function page(dots) {
    function element(className, parent) {
        return {
            closest: function(selector) {
                return selector === '.' + className ? this : (parent ? parent.closest(selector) : null);
            }
        };
    }
    function listening(target) {
        var listeners = {};
        target.addEventListener = function(type, listener) { listeners[type] = listener; };
        target.fire = function(type, event) { listeners[type](event); };
        return target;
    }

    var circles = dots.map(function(dot) {
        var place = null;
        if (dot.label) {
            place = element('travel-map__place', null);
            place.getAttribute = function() { return dot.label; };
            place.querySelector = function() { return circle; };
        }
        var circle = element('travel-map__dot', element('travel-map__mark', place));
        circle.getBoundingClientRect = function() {
            return { left: dot.x - dot.r, top: 100 - dot.r, width: 2 * dot.r, height: 2 * dot.r };
        };
        return circle;
    });
    var tip = { hidden: true, style: {}, getBoundingClientRect: function() { return TIP; } };
    var frame = listening({
        querySelectorAll: function(selector) {
            assert.equal(selector, '.travel-map__dot');
            return circles;
        },
        getBoundingClientRect: function() { return { left: 0, top: 0, width: FRAME.width, height: FRAME.height }; }
    });
    var doc = listening({
        getElementById: function(id) { return id === 'travel-map' ? frame : tip; }
    });
    var water = element('travel-map__svg', null);
    global.window = listening({});
    tooltip.init(doc);

    function target(i) { return i === null ? water : circles[i]; }
    return {
        // The tooltip's text, or null when it is hidden.
        shown: function() { return tip.hidden ? null : tip.textContent; },
        // Which dot is under the pointer (null for none), and where it is.
        tap: function(i, x) {
            doc.fire('pointerdown', { target: target(i), pointerType: 'touch' });
            frame.fire('click', { target: target(i), clientX: x, clientY: 100 });
        },
        press: function(i) { doc.fire('pointerdown', { target: target(i), pointerType: 'mouse' }); },
        enter: function(i, type) { frame.fire('pointerover', { target: target(i), pointerType: type || 'mouse' }); },
        leave: function(i) { frame.fire('pointerout', { target: target(i), relatedTarget: water, pointerType: 'mouse' }); },
        focus: function(i) { frame.fire('focusin', { target: target(i) }); },
        blur: function(i) { frame.fire('focusout', { target: target(i) }); },
        key: function(key) { doc.fire('keydown', { key: key }); }
    };
}

var A = { x: 100, r: 5, label: 'Toronto, ON, Canada' };
var B = { x: 250, r: 5, label: 'Miami, FL, United States' };

test('a tap on or near a dot shows its place; a tap elsewhere hides it', function() {
    var map = page([A, B]);
    map.tap(0, 100);
    assert.equal(map.shown(), A.label);
    map.tap(null, 235);
    assert.equal(map.shown(), B.label);
    map.tap(null, 180);
    assert.equal(map.shown(), null);
    map.tap(0, 100);
    map.press(null);
    assert.equal(map.shown(), null);
});

test('a tap on a dot without a label never shows its neighbour\'s place', function() {
    var apart = page([A, { x: 120, r: 5 }]);
    apart.tap(1, 120);
    assert.equal(apart.shown(), null);

    // A big dot whose edge is closer to the tap than the small one's own.
    var overlapping = page([{ x: 100, r: 21, label: A.label }, { x: 111, r: 9 }]);
    overlapping.tap(1, 111);
    assert.equal(overlapping.shown(), null);
    overlapping.tap(0, 90);
    assert.equal(overlapping.shown(), A.label);
});

test('hovering shows a dot\'s place until the mouse leaves; touch does not hover', function() {
    var map = page([A, { x: 200, r: 5 }]);
    map.enter(0);
    assert.equal(map.shown(), A.label);
    map.leave(0);
    assert.equal(map.shown(), null);
    map.enter(1);
    assert.equal(map.shown(), null);
    map.enter(0, 'touch');
    assert.equal(map.shown(), null);
});

test('keyboard focus shows a dot\'s place until it moves on', function() {
    var map = page([A, B]);
    map.focus(0);
    assert.equal(map.shown(), A.label);
    map.blur(0);
    assert.equal(map.shown(), null);
    map.focus(1);
    assert.equal(map.shown(), B.label);
});

test('after hovering another dot, the focused one is shown again', function() {
    var map = page([A, B]);
    map.focus(0);
    map.enter(1);
    assert.equal(map.shown(), B.label);
    map.leave(1);
    assert.equal(map.shown(), A.label);
});

test('Escape hides the tooltip, however it was opened; other keys do not', function() {
    ['enter', 'focus', 'tap'].forEach(function(open) {
        var map = page([A]);
        map[open](0, open === 'tap' ? 100 : undefined);
        map.key('Shift');
        assert.equal(map.shown(), A.label, open);
        map.key('Escape');
        assert.equal(map.shown(), null, open);
    });
});
