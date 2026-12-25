// The Total time page's map: shows where a dot's people came from when it is
// hovered, tapped or focused. The text is the dot's own aria-label, so
// everyone gets the same words. Dots without one have no tooltip.
(function(root, factory) {
    var api = factory();
    if (typeof module === 'object' && module.exports) {
        module.exports = api;
    } else {
        root.TravelMap = api;
    }
    if (typeof document !== 'undefined') {
        document.addEventListener('DOMContentLoaded', function() {
            api.init(document);
        });
    }
}(this, function() {
    var EDGE = 8;       // px kept clear between the tooltip and the frame
    var GAP = 8;        // px between the tooltip and its dot
    var TAP_REACH = 24; // px around a tap: dots are small on a phone

    // Top-left corner for a tip of this size: centered above the dot, below it
    // if there is no room, and always inside the frame. dot is { x, y, r }
    // from the frame's top-left corner; everything is in px.
    function position(dot, tip, frame) {
        function clamp(value, max) {
            return Math.max(EDGE, Math.min(value, max - EDGE));
        }
        var top = dot.y - dot.r - GAP - tip.height;
        if (top < EDGE) top = dot.y + dot.r + GAP;
        return {
            left: clamp(dot.x - tip.width / 2, frame.width - tip.width),
            top: clamp(top, frame.height - tip.height)
        };
    }

    // Index of the closest dot whose edge is within reach of the point, or -1.
    function nearest(dots, x, y, reach) {
        var best = -1, bestDistance = reach;
        dots.forEach(function(dot, i) {
            var distance = Math.hypot(dot.x - x, dot.y - y) - dot.r;
            if (distance <= bestDistance) {
                best = i;
                bestDistance = distance;
            }
        });
        return best;
    }

    function init(doc) {
        var frame = doc.getElementById('travel-map');
        var tip = doc.getElementById('travel-map-tip');
        if (!frame || !tip) {
            return;
        }

        // Every dot, labelled or not.
        var dots = Array.from(frame.querySelectorAll('.travel-map__dot'));
        var shown = null;  // the dot whose tooltip is up
        var pinned = null; // the tapped or focused dot, which outlasts a hover

        function placeAt(target) {
            return target && target.closest ? target.closest('.travel-map__place') : null;
        }

        // Measured each time: the map scales with the window.
        function circle(dot) {
            var box = dot.getBoundingClientRect();
            var origin = frame.getBoundingClientRect();
            return {
                x: box.left + box.width / 2 - origin.left,
                y: box.top + box.height / 2 - origin.top,
                r: box.width / 2
            };
        }

        function show(place) {
            shown = place;
            tip.hidden = !place;
            if (!place) {
                return;
            }
            tip.textContent = place.getAttribute('aria-label');
            var at = position(circle(place.querySelector('.travel-map__dot')), tip.getBoundingClientRect(), frame.getBoundingClientRect());
            tip.style.left = at.left + 'px';
            tip.style.top = at.top + 'px';
        }

        function pin(place) {
            pinned = place;
            show(place);
        }

        // Touch also sends these, but a finger can't hover: taps are clicks.
        frame.addEventListener('pointerover', function(event) {
            var place = placeAt(event.target);
            if (event.pointerType !== 'touch' && place) {
                show(place);
            }
        });
        frame.addEventListener('pointerout', function(event) {
            var place = placeAt(event.target);
            if (event.pointerType !== 'touch' && place && place !== placeAt(event.relatedTarget)) {
                show(pinned);
            }
        });

        frame.addEventListener('focusin', function(event) {
            var place = placeAt(event.target);
            if (place) {
                pin(place);
            }
        });
        frame.addEventListener('focusout', function(event) {
            if (pinned && pinned === placeAt(event.target)) {
                pin(null);
            }
        });

        // The dot under the tap, else the closest one within reach. A dot
        // without a label shows nothing, never its neighbour's place.
        frame.addEventListener('click', function(event) {
            var hit = event.target;
            if (!hit.closest('.travel-map__mark')) {
                var origin = frame.getBoundingClientRect();
                hit = dots[nearest(dots.map(circle), event.clientX - origin.left, event.clientY - origin.top, TAP_REACH)];
            }
            pin(placeAt(hit) || null);
        });

        // Not click: iOS doesn't send it for taps on plain page background.
        doc.addEventListener('pointerdown', function(event) {
            if (shown && placeAt(event.target) !== shown) {
                pin(null);
            }
        });
        doc.addEventListener('keydown', function(event) {
            if (event.key === 'Escape') {
                pin(null);
            }
        });

        window.addEventListener('resize', function() {
            show(shown);
        });
    }

    return {
        position: position,
        nearest: nearest,
        init: init
    };
}));
