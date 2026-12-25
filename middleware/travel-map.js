// The Total time page's map: where attendees traveled from, drawn server-side
// as SVG over a bundled outline (see scripts/build-map-data.js), so the page
// needs no tile server. Nothing in here ever sees a name or a clean date
// except originsFrom, which reduces records to places, their labels and counts.
var outline = require('./map-data.json');

var WIDTH = 960;
var HEIGHT = 600;
var PADDING = 70;         // keeps dots off the edges
var PADDING_TOP = 130;    // the venue pin stands above its place
var MIN_SPAN = 5;         // degrees of longitude; wide enough to recognize a region
var MAX_STATES_SPAN = 75; // state lines are only clutter on a wider map
var MAX_LATITUDE = 84;
var BLEED = 10;           // clip outside the frame so cut edges stay hidden

function round2(value) {
    return Math.round(value * 100) / 100;
}

// Mercator, with y in the same units as degrees of longitude and growing down.
function mercatorY(lat) {
    var clamped = Math.max(-MAX_LATITUDE, Math.min(MAX_LATITUDE, lat));
    return -Math.log(Math.tan(Math.PI / 4 + clamped * Math.PI / 360)) * 180 / Math.PI;
}

function prepare(lines) {
    return lines.map(function(flat) {
        var points = [];
        var box = [Infinity, Infinity, -Infinity, -Infinity];
        for (var i = 0; i < flat.length; i += 2) {
            var x = flat[i] / 100, y = mercatorY(flat[i + 1] / 100);
            points.push([x, y]);
            box = [Math.min(box[0], x), Math.min(box[1], y), Math.max(box[2], x), Math.max(box[3], y)];
        }
        return { points: points, box: box };
    });
}

var shapes = {
    land: prepare(outline.land),
    lakes: prepare(outline.lakes),
    borders: prepare(outline.borders),
    states: prepare(outline.states)
};

// The western edge of the narrowest window holding every longitude, so that
// places on both sides of the date line sit next to each other.
function westEdge(longitudes) {
    var sorted = longitudes.slice().sort(function(a, b) { return a - b; });
    var west = sorted[0];
    var widest = sorted[0] + 360 - sorted[sorted.length - 1];
    for (var i = 1; i < sorted.length; i++) {
        if (sorted[i] - sorted[i - 1] > widest) {
            widest = sorted[i] - sorted[i - 1];
            west = sorted[i];
        }
    }
    return west;
}

// Fit the frame to the places: { x, y, scale } of its top-left corner.
function fitView(places) {
    var west = westEdge(places.map(function(p) { return p.lon; }));
    var xs = places.map(function(p) { return p.lon < west ? p.lon + 360 : p.lon; });
    var ys = places.map(function(p) { return mercatorY(p.lat); });
    var left = Math.min.apply(null, xs), right = Math.max.apply(null, xs);
    var top = Math.min.apply(null, ys), bottom = Math.max.apply(null, ys);

    var scale = Math.min(
        WIDTH / MIN_SPAN,
        (WIDTH - 2 * PADDING) / (right - left),
        (HEIGHT - PADDING_TOP - PADDING) / (bottom - top)
    );
    // Never show the same part of the world twice.
    scale = Math.max(scale, WIDTH / 360);

    return {
        west: west,
        x: (left + right) / 2 - WIDTH / scale / 2,
        y: (top + bottom) / 2 - (HEIGHT + PADDING_TOP - PADDING) / scale / 2,
        scale: scale
    };
}

// Clip a closed ring to the frame, one side at a time (Sutherland-Hodgman).
function clipRing(points) {
    [[0, -BLEED, 1], [0, WIDTH + BLEED, -1], [1, -BLEED, 1], [1, HEIGHT + BLEED, -1]].forEach(function(side) {
        var axis = side[0], limit = side[1], sign = side[2];
        var out = [];
        points.forEach(function(point, i) {
            var previous = points[(i || points.length) - 1];
            var inside = (point[axis] - limit) * sign >= 0;
            if (inside !== ((previous[axis] - limit) * sign >= 0)) {
                var t = (limit - previous[axis]) / (point[axis] - previous[axis]);
                out.push([previous[0] + t * (point[0] - previous[0]), previous[1] + t * (point[1] - previous[1])]);
            }
            if (inside) out.push(point);
        });
        points = out;
    });
    return points.length ? [points] : [];
}

// Keep the stretches of an open line that can touch the frame.
function clipLine(points) {
    var out = [], run = null;
    for (var i = 1; i < points.length; i++) {
        var a = points[i - 1], b = points[i];
        var visible = Math.max(a[0], b[0]) >= -BLEED && Math.min(a[0], b[0]) <= WIDTH + BLEED &&
            Math.max(a[1], b[1]) >= -BLEED && Math.min(a[1], b[1]) <= HEIGHT + BLEED;
        if (!visible) {
            run = null;
        } else if (run) {
            run.push(b);
        } else {
            run = [a, b];
            out.push(run);
        }
    }
    return out;
}

// SVG path data for the part of these shapes inside the frame.
function draw(kind, view, closed) {
    var d = '';
    var right = view.x + WIDTH / view.scale, bottom = view.y + HEIGHT / view.scale;
    shapes[kind].forEach(function(shape) {
        var box = shape.box;
        // The frame may run past the date line, so try the neighbours too.
        [-360, 0, 360].forEach(function(shift) {
            if (box[2] + shift < view.x || box[0] + shift > right || box[3] < view.y || box[1] > bottom) return;
            var points = shape.points.map(function(p) {
                return [(p[0] + shift - view.x) * view.scale, (p[1] - view.y) * view.scale];
            });
            (closed ? clipRing(points) : clipLine(points)).forEach(function(part) {
                // Drop points very close together: too fine to see at this zoom.
                var last = null;
                var kept = part.filter(function(p, i) {
                    if (last && i < part.length - 1 && Math.hypot(p[0] - last[0], p[1] - last[1]) < 1.5) return false;
                    last = p;
                    return true;
                });
                if (kept.length < (closed ? 3 : 2)) return;
                d += 'M' + kept.map(function(p) {
                    return p[0].toFixed(1) + ' ' + p[1].toFixed(1);
                }).join('L') + (closed ? 'Z' : '');
            });
        });
    });
    return d;
}

// One person is a plain dot; shared dots grow with the count (by area) and
// have room for the number.
function radius(count) {
    return count === 1 ? 9 : Math.min(34, Math.round(10 + 3.5 * Math.sqrt(count)));
}

// The label given most often (the first of them on a tie), or ''.
function mostCommon(labels) {
    var counts = new Map();
    labels.forEach(function(label) { counts.set(label, (counts.get(label) || 0) + 1); });
    var best = '';
    counts.forEach(function(count, label) {
        if (count > (counts.get(best) || 0)) best = label;
    });
    return best;
}

var self = {
    // Stored records to [{ lat, lon, label, count }], one per distinct place.
    // label is "City, State, Country", or '' if none of its records has one.
    // Coordinates are rounded to 2 decimals (about a kilometre).
    'originsFrom': function(data) {
        var places = new Map();
        Object.keys(data || {}).forEach(function(key) {
            var record = JSON.parse(data[key]);
            if (!Number.isFinite(record.fromLat) || !Number.isFinite(record.fromLon)) return;
            var lat = round2(record.fromLat), lon = round2(record.fromLon);
            var id = lat + ',' + lon;
            if (!places.has(id)) places.set(id, { lat: lat, lon: lon, labels: [], count: 0 });
            var place = places.get(id);
            place.count += 1;
            if (record.fromLabel) place.labels.push(record.fromLabel);
        });
        return Array.from(places.values(), function(place) {
            return { lat: place.lat, lon: place.lon, label: mostCommon(place.labels), count: place.count };
        });
    },

    // Everything the view draws, in SVG units, or null with nothing to show.
    'build': function(origins, venue) {
        if (!origins.length) return null;

        var place = { lat: round2(venue.lat), lon: round2(venue.lon) };
        var view = fitView(origins.concat(place));

        function position(p) {
            var lon = p.lon < view.west ? p.lon + 360 : p.lon;
            return {
                x: Number(((lon - view.x) * view.scale).toFixed(1)),
                y: Number(((mercatorY(p.lat) - view.y) * view.scale).toFixed(1))
            };
        }

        // Biggest first, so small dots stay visible on top.
        var dots = origins.slice().sort(function(a, b) { return b.count - a.count; }).map(function(origin) {
            return Object.assign(position(origin), { label: origin.label || '', count: origin.count, r: radius(origin.count) });
        });

        // Stand the pin on top of a dot at the venue instead of over its number.
        var pin = position(place);
        pin.lift = dots.reduce(function(lift, dot) {
            var covered = Math.hypot(dot.x - pin.x, dot.y - pin.y) < dot.r;
            return covered ? Math.max(lift, Math.round(pin.y - dot.y + dot.r)) : lift;
        }, 0);

        return {
            width: WIDTH,
            height: HEIGHT,
            land: draw('land', view, true),
            lakes: draw('lakes', view, true),
            borders: draw('borders', view, false),
            states: WIDTH / view.scale <= MAX_STATES_SPAN ? draw('states', view, false) : '',
            dots: dots,
            venue: pin
        };
    }
};

module.exports = self;
