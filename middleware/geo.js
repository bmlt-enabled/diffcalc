// Server-side client for the BMLT Geo API (https://github.com/bmlt-enabled/geo-api).
//
// The bearer key stays on the server: it is only ever sent in the
// Authorization header of the outbound request, never rendered, logged or
// put in a URL. Every failure (bad status, no results, timeout, network
// error, malformed JSON) resolves to null so callers can carry on without a
// location.

var travelFrom = require('./location');

var TIMEOUT_MS = 3000;

function config() {
    var url = process.env.GEO_API_URL;
    var key = process.env.GEO_API_KEY;
    if (!url || !key) {
        return null;
    }
    return { url: url.replace(/\/+$/, ''), key: key };
}

// The travel feature is on only when both env vars are set.
function isEnabled() {
    return config() !== null;
}

// Geocode free text. Resolves to { address, label, country, state, lat, lon }
// or null. country and state are '' when the result doesn't name a listed one.
// label is "City, State, Country" with no street or postal code, or ''.
async function geocode(search, referrer) {
    var cfg = config();
    var text = (search || '').trim();
    if (!cfg || !text) {
        return null;
    }

    var params = new URLSearchParams({
        application: 'diffcalc',
        search: text,
        language: 'en'
    });
    if (referrer) {
        params.set('referrer', referrer);
    }

    try {
        var response = await fetch(cfg.url + '/api/geocode?' + params.toString(), {
            headers: {
                'Authorization': 'Bearer ' + cfg.key,
                'Accept': 'application/json'
            },
            signal: AbortSignal.timeout(TIMEOUT_MS)
        });

        if (!response.ok) {
            console.warn('Geo API lookup failed with HTTP ' + response.status);
            return null;
        }

        var body = await response.json();
        if (!body || body.status !== 'OK' || !Array.isArray(body.results) || body.results.length === 0) {
            console.warn('Geo API lookup returned no location (status ' + (body && body.status) + ')');
            return null;
        }

        var result = body.results[0];
        var location = result.geometry && result.geometry.location;
        var lat = location && Number(location.lat);
        var lon = location && Number(location.lng);
        if (!Number.isFinite(lat) || !Number.isFinite(lon)) {
            console.warn('Geo API lookup returned a result without coordinates');
            return null;
        }

        return {
            address: result.formatted_address || text,
            label: travelFrom.labelFromResult(result),
            country: travelFrom.countryFromResult(result),
            state: travelFrom.stateFromResult(result),
            lat: lat,
            lon: lon
        };
    } catch (err) {
        console.warn('Geo API lookup failed: ' + (err && err.name === 'TimeoutError' ? 'timed out' : (err && err.name) || 'error'));
        return null;
    }
}

module.exports = {
    isEnabled: isEnabled,
    geocode: geocode,
    TIMEOUT_MS: TIMEOUT_MS
};
