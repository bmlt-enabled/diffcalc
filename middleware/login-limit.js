// Slows down password guessing: after MAX_FAILURES wrong passwords from one
// address, logins from it are refused until WINDOW_MS after the first one.
// Kept in memory, so it starts empty after a restart.
var net = require('net');

var MAX_FAILURES = 10;
var WINDOW_MS = 15 * 60 * 1000;
var MAX_ADDRESSES = 10000;

var failures = new Map(); // address -> { count, until }

// Render puts Cloudflare in front of the app, which names the visitor in
// CF-Connecting-IP. X-Forwarded-For is not used: visitors can send their own.
// Without the header (local use) this is the address that connected.
function addressOf(req) {
    var header = req.get('cf-connecting-ip');
    var address = net.isIP(header || '') ? header : (req.socket.remoteAddress || 'unknown');
    if (!net.isIPv6(address) || /\./.test(address)) {
        return address;
    }
    // One IPv6 visitor usually has a whole /64 to pick addresses from.
    var halves = address.split('%')[0].toLowerCase().split('::');
    var head = halves[0] ? halves[0].split(':') : [];
    var tail = halves[1] ? halves[1].split(':') : [];
    while (halves.length > 1 && head.length + tail.length < 8) head.push('0');
    return head.concat(tail).slice(0, 4).map(function(part) { return parseInt(part, 16).toString(16); }).join(':');
}

function isBlocked(req) {
    var entry = failures.get(addressOf(req));
    return !!entry && entry.until > Date.now() && entry.count >= MAX_FAILURES;
}

function recordFailure(req) {
    var address = addressOf(req);
    var now = Date.now();
    var entry = failures.get(address);
    if (entry && entry.until > now) {
        entry.count += 1;
        return;
    }
    failures.delete(address);
    if (failures.size >= MAX_ADDRESSES) {
        failures.delete(failures.keys().next().value); // the oldest
    }
    failures.set(address, { count: 1, until: now + WINDOW_MS });
}

function reset(req) {
    failures.delete(addressOf(req));
}

module.exports = {
    MAX_FAILURES: MAX_FAILURES,
    WINDOW_MS: WINDOW_MS,
    addressOf: addressOf,
    isBlocked: isBlocked,
    recordFailure: recordFailure,
    reset: reset
};
