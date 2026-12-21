#!/usr/bin/env node
// Rebuilds middleware/map-data.json, the outline behind the Total time map,
// from Natural Earth (public domain, https://www.naturalearthdata.com/).
// Only needed to change or update the outline:
//   node scripts/build-map-data.js [directory with the .geojson files]
// Without a directory it downloads them.
var fs = require('fs');
var path = require('path');

var SOURCE = 'https://raw.githubusercontent.com/nvkelso/natural-earth-vector/v5.1.2/geojson/';
var OUTPUT = path.join(__dirname, '..', 'middleware', 'map-data.json');
var TOLERANCE = 1; // hundredths of a degree

async function load(name) {
    var directory = process.argv[2];
    if (directory) {
        return JSON.parse(fs.readFileSync(path.join(directory, name + '.geojson'), 'utf8')).features;
    }
    var res = await fetch(SOURCE + name + '.geojson');
    if (!res.ok) throw new Error(name + ': HTTP ' + res.status);
    return (await res.json()).features;
}

// Distance from p to the segment a-b.
function offset(p, a, b) {
    var dx = b[0] - a[0], dy = b[1] - a[1];
    var length = dx * dx + dy * dy;
    var t = length ? Math.max(0, Math.min(1, ((p[0] - a[0]) * dx + (p[1] - a[1]) * dy) / length)) : 0;
    return Math.hypot(p[0] - a[0] - t * dx, p[1] - a[1] - t * dy);
}

// Douglas-Peucker: drop points that barely change the line.
function simplify(points) {
    var keep = new Set([0, points.length - 1]);
    var stack = [[0, points.length - 1]];
    while (stack.length) {
        var range = stack.pop(), worst = TOLERANCE, at = -1;
        for (var i = range[0] + 1; i < range[1]; i++) {
            var d = offset(points[i], points[range[0]], points[range[1]]);
            if (d > worst) { worst = d; at = i; }
        }
        if (at !== -1) {
            keep.add(at);
            stack.push([range[0], at], [at, range[1]]);
        }
    }
    return points.filter(function(_, i) { return keep.has(i); });
}

// Every ring or line as one flat [lon, lat, lon, lat, ...] list, in
// hundredths of a degree.
function lines(features, minPoints) {
    var out = [];
    features.forEach(function(feature) {
        var c = feature.geometry.coordinates;
        var parts = {
            LineString: function() { return [c]; },
            MultiLineString: function() { return c; },
            Polygon: function() { return c; },
            MultiPolygon: function() { return c.flat(); }
        }[feature.geometry.type]();
        parts.forEach(function(part) {
            var points = simplify(part.map(function(p) {
                return [Math.round(p[0] * 100), Math.round(p[1] * 100)];
            }));
            if (points.length >= minPoints) out.push(points.flat());
        });
    });
    return out;
}

async function main() {
    var land = await load('ne_50m_land');
    var lakes = await load('ne_50m_lakes');
    var borders = await load('ne_50m_admin_0_boundary_lines_land');
    var states = await load('ne_50m_admin_1_states_provinces_lines');

    var data = {
        land: lines(land, 4),
        lakes: lines(lakes.filter(function(f) { return f.properties.scalerank <= 1; }), 4),
        borders: lines(borders.filter(function(f) { return !/^Disputed/.test(f.properties.FEATURECLA); }), 2),
        states: lines(states, 2)
    };
    fs.writeFileSync(OUTPUT, JSON.stringify(data) + '\n');
    console.log(OUTPUT, fs.statSync(OUTPUT).size, 'bytes');
}

main().catch(function(err) {
    console.error(err);
    process.exit(1);
});
