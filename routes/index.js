var crypto = require('crypto');
var express = require('express');
var store = require('../middleware/store');
var calculator = require('../middleware/calculator');
var qrcode = require('../middleware/qrcode');
var geo = require('../middleware/geo');
var travelFrom = require('../middleware/location');
var countries = require('../middleware/countries');
var states = require('../middleware/states');
var travelMap = require('../middleware/travel-map');
var loginLimit = require('../middleware/login-limit');
var router = express.Router();

// Routes that use the database are async and await every call: Express then
// turns a failure into an error page. In a callback it would stop the server.

// Event addresses are put into redirects ('/' + hash). A slash or backslash
// (sent as %2F or %5C) would turn those into links to another site.
router.param('hash', function(req, res, next, hash) {
  if (hash.length > 100 || /[\/\\\x00-\x1f\x7f]/.test(hash)) {
    return res.status(404).send('No one lives here yet!');
  }
  next();
});

// ---------- Distance traveled (BMLT Geo API) ----------

var MAX_PLACE_LENGTH = 200;
// Fields derived from geocoding "from". They are only ever set by the server.
var TRAVEL_FIELDS = ['from', 'fromAddress', 'fromLat', 'fromLon', 'miles'];

function cleanPlace(value) {
  return (typeof value === 'string' ? value.trim() : '').slice(0, MAX_PLACE_LENGTH);
}

// The travel feature is on and this event has a geocoded venue.
function venueReady(configuration) {
  return geo.isEnabled() && !!configuration &&
    Number.isFinite(configuration.venueLat) && Number.isFinite(configuration.venueLon);
}

// ---------- Attendee form fields: off | optional | required ----------

function emailMode(configuration) {
  return store.fieldMode(configuration && configuration.emailMode);
}

function locationMode(configuration) {
  return store.fieldMode(configuration && configuration.locationMode);
}

// "Where did you travel from?" needs a geocoded venue and must not be turned off.
function locationShown(configuration) {
  return venueReady(configuration) && locationMode(configuration) !== 'off';
}

// A posted mode setting, or undefined (keep the stored one) if missing or bad.
function postedMode(value) {
  return ['off', 'optional', 'required'].indexOf(value) === -1 ? undefined : value;
}

// The event page URL, sent to the Geo API as the referrer.
function eventUrl(req, hash) {
  return 'https://' + req.get('host') + '/' + hash;
}

function hasCoordinates(record) {
  return !!record && Number.isFinite(record.fromLat) && Number.isFinite(record.fromLon);
}

function milesTo(record, venue) {
  return Math.round(calculator.distanceMiles(record.fromLat, record.fromLon, venue.venueLat, venue.venueLon));
}

function clearTravel(record) {
  TRAVEL_FIELDS.forEach(function(field) { delete record[field]; });
}

function copyTravel(from, to) {
  if (!from) return;
  TRAVEL_FIELDS.forEach(function(field) {
    if (from[field] !== undefined) to[field] = from[field];
  });
}

// Geocode the typed origin and store address, coordinates and miles on the
// record. A failed lookup keeps only the typed text: the clean time is still
// saved, just without a distance.
async function applyTravel(record, from, configuration, referrer) {
  record.from = from;
  var place = await geo.geocode(from, referrer);
  if (!place) return;
  record.fromAddress = place.address;
  record.fromLat = place.lat;
  record.fromLon = place.lon;
  record.miles = milesTo(record, configuration);
}

// After the venue moves (or is cleared), recompute every stored distance from
// the saved coordinates. No geocoding needed.
async function recalculateMiles(hash, configuration) {
  var all = await store.getAll(hash);
  var keys = Object.keys(all || {});
  for (var i = 0; i < keys.length; i++) {
    var record = JSON.parse(all[keys[i]]);
    if (!hasCoordinates(record)) continue;
    if (Number.isFinite(configuration.venueLat) && Number.isFinite(configuration.venueLon)) {
      record.miles = milesTo(record, configuration);
    } else {
      delete record.miles;
    }
    var err = await store.save(hash, keys[i], record);
    if (err) throw err;
  }
}

// Password for configure page (from environment variable)
var CONFIGURE_PASSWORD = process.env.CONFIGURE_PASSWORD;
if (!CONFIGURE_PASSWORD) {
  console.warn('CONFIGURE_PASSWORD is not set: organiser login is disabled');
}

var LOGIN_MS = 24 * 60 * 60 * 1000;

function sha256(text) {
  return crypto.createHash('sha256').update(text).digest();
}

// Never true when no password is configured.
function passwordMatches(password) {
  return !!CONFIGURE_PASSWORD && typeof password === 'string' &&
    crypto.timingSafeEqual(sha256(password), sha256(CONFIGURE_PASSWORD));
}

// Middleware to check if user is authenticated for configure routes
function requireAuth(req, res, next) {
  // The signed value is the time the login ends.
  if (Number(req.signedCookies.configureAuth) > Date.now()) {
    next();
  } else {
    res.redirect('/' + req.params.hash + '/configure/login');
  }
}

router.get('/:hash', async function(req, res) {
  var configuration = await store.getConfig(req.params.hash);
  if (!configuration) {
    return res.status(404).send('No one lives here yet!');
  }
  res.render('index', {
    hash: req.params.hash,
    configuration: configuration,
    travelEnabled: locationShown(configuration),
    emailMode: emailMode(configuration),
    locationMode: locationMode(configuration),
    countryChoices: countries.choices(configuration.venueCountry),
    stateChoices: states.choices(configuration.venueCountry, configuration.venueState),
    error: req.query.error || null
  });
});

router.post("/:hash/submit", async function(req, res) {
  // Plain numbers, so "01" and " 1" are the same date as "1".
  var day = String(Number(req.body.day));
  var month = String(Number(req.body.month));
  var year = String(Number(req.body.year));
  var firstname = (req.body.firstname || '').trim();
  var lastname = (req.body.lastname || '').trim();
  var postedEmail = (req.body.email || '').trim();

  // The form's own limits are lower or equal; this stops oversized records.
  if (firstname.length > 50 || lastname.length > 50 || postedEmail.length > 254) {
    return res.status(400).send('Bad request');
  }

  // Only these are stored, plus the travel fields the server derives below.
  // Anything else that was posted is ignored.
  var allFields = { firstname: firstname, lastname: lastname, day: day, month: month, year: year };
  var postedPlace = req.body;

  // The visitor's own date, only used to know their "today". Never stored.
  var today = calculator.today(req.body.localDate);

  var hash = req.params.hash;

  if (Number(year) < 1900 || !calculator.isValidCleanDate(year, month, day, today)) {
    return res.redirect('/' + hash + '?error=invalid-date');
  }

  // Use lowercase for key to make duplicate check case-insensitive
  var key = firstname.toLowerCase() + "_" + lastname.toLowerCase() + "_" + month + "-" + day + "-" + year;

  var configuration = await store.getConfig(hash);
  if (!configuration) {
    return res.status(404).send('No one lives here yet!');
  }
  var askEmail = emailMode(configuration);

  if (askEmail !== 'off') {
    allFields.email = postedEmail;
  }

  // The browser enforces these too; check again in case it didn't.
  if (askEmail === 'required' && !postedEmail) {
    return res.redirect('/' + hash + '?error=email-required');
  }
  var from = '';
  if (locationShown(configuration)) {
    var place = travelFrom.readLocation(postedPlace, locationMode(configuration));
    if (place.error) {
      return res.redirect('/' + hash + '?error=' + place.error);
    }
    from = cleanPlace(place.from);
  }

  // Check for duplicate before saving
  if (await store.get(hash, key)) {
    return res.redirect('/' + hash + '?error=duplicate');
  }

  // No duplicate - calculate and save. A required location that can't be
  // found still saves: the clean time matters more than the distance.
  var calculated = calculator.calculate(year, month, day, today);
  if (from) {
    await applyTravel(allFields, from, configuration, eventUrl(req, hash));
  }
  if (await store.save(hash, key, allFields)) {
    return res.redirect('/' + hash + '?error=save-failed');
  }
  res.render('submitted', { hash: hash, allFields: allFields, calculated: calculated });
});

router.get("/:hash/total", async function(req, res) {
  var configuration = await store.getConfig(req.params.hash);
  var results = await store.getAll(req.params.hash);
  // This page is projected in the room: the view gets places and counts,
  // never the records themselves.
  var map = locationShown(configuration)
    ? travelMap.build(travelMap.originsFrom(results), { lat: configuration.venueLat, lon: configuration.venueLon })
    : null;

  res.render('total', {
    hash: req.params.hash,
    total: calculator.grandTotal(results),
    map: map,
    travelEnabled: geo.isEnabled() && locationMode(configuration) !== 'off'
  });
});

router.get("/:hash/export", requireAuth, async function(req, res) {
  var results = await store.export(req.params.hash);
  res.writeHead(200, {
    'Content-Type': 'application/force-download',
    'Content-disposition': 'attachment; filename=emails.txt'
  });
  res.end(results);
});

router.get("/:hash/qr", async function(req, res) {
  var formUrl = 'https://' + req.get('host') + '/' + req.params.hash;
  var configuration = await store.getConfig(req.params.hash);
  if (!configuration) {
    return res.status(404).send('No one lives here yet!');
  }
  var qrCodeDataUrl = await new Promise(function(resolve) { qrcode.generate(formUrl, resolve); });
  if (!qrCodeDataUrl) {
    return res.status(500).send("Error generating QR code");
  }
  res.render('qr-code', {
    hash: req.params.hash,
    qrCodeUrl: qrCodeDataUrl,
    formUrl: formUrl,
    configuration: configuration
  });
});

// Login page for configure
router.get("/:hash/configure/login", function(req, res, next) {
  res.render('configure-login', { hash: req.params.hash, error: null });
});

router.post("/:hash/configure/login", function(req, res, next) {
  // Checked before the password, so a blocked guesser can't tell a right one.
  if (loginLimit.isBlocked(req)) {
    return res.status(429).render('configure-login', {
      hash: req.params.hash,
      error: 'Too many wrong passwords. Try again in 15 minutes.'
    });
  }
  if (passwordMatches(req.body.password)) {
    loginLimit.reset(req);
    res.cookie('configureAuth', String(Date.now() + LOGIN_MS), {
      signed: true,
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: LOGIN_MS
    });
    res.redirect('/' + req.params.hash + '/configure');
  } else {
    loginLimit.recordFailure(req);
    res.render('configure-login', { hash: req.params.hash, error: 'Invalid password' });
  }
});

router.get("/:hash/configure/logout", function(req, res, next) {
  res.clearCookie('configureAuth');
  res.redirect('/' + req.params.hash);
});

async function renderConfigure(req, res, configuration, venueError) {
  var results = await store.getAll(req.params.hash);
  var records = Object.keys(results).map(function(key) {
    var record = JSON.parse(results[key]);
    record._key = key;
    return record;
  });

  res.render('configure', {
    hash: req.params.hash,
    configuration: configuration,
    records: records,
    travelEnabled: geo.isEnabled(),
    venueError: venueError || null
  });
}

router.get("/:hash/configure", requireAuth, async function(req, res) {
  await renderConfigure(req, res, await store.getConfig(req.params.hash), null);
});

router.post("/:hash/configure/save", requireAuth, async function(req, res) {
  var hash = req.params.hash;
  var title = req.body.title;
  var message = req.body.message;
  var modes = {
    emailMode: postedMode(req.body.emailMode),
    // Only on the form when the travel feature is on; undefined keeps it.
    locationMode: postedMode(req.body.locationMode)
  };
  var venue; // undefined keeps the stored venue

  // Feature off: leave any stored venue untouched.
  if (geo.isEnabled()) {
    var venueText = cleanPlace(req.body.venue);
    var existing = await store.getConfig(hash);
    var oldLabel = (existing && existing.venueLabel) || '';

    if (venueText === oldLabel && (venueText === '' || venueReady(existing))) {
      venue = undefined;
    } else if (venueText === '') {
      venue = { label: null, address: null, country: null, state: null, lat: null, lon: null };
    } else {
      var place = await geo.geocode(venueText, eventUrl(req, hash));
      if (!place) {
        // Keep what was typed and say why nothing was saved.
        var typed = Object.assign({}, existing || {}, {
          title: title,
          message: message,
          venueLabel: venueText,
          venueAddress: ''
        });
        if (modes.emailMode) typed.emailMode = modes.emailMode;
        if (modes.locationMode) typed.locationMode = modes.locationMode;
        return renderConfigure(req, res, typed, 'not-found');
      }
      venue = { label: venueText, address: place.address, country: place.country, state: place.state, lat: place.lat, lon: place.lon };
    }
  }

  await store.saveConfig(hash, Object.assign({ title: title, message: message, venue: venue }, modes));
  if (venue !== undefined) {
    await recalculateMiles(hash, { venueLat: venue.lat, venueLon: venue.lon });
  }
  res.redirect('/' + hash + '/configure');
});

router.post("/:hash/record/delete", requireAuth, async function(req, res) {
  await store.delete(req.params.hash, req.body.key || '');
  res.redirect('/' + req.params.hash + '/configure');
});

// Express has already decoded :key. Decoding it again broke names with a "%".
router.get("/:hash/record/edit/:key", requireAuth, async function(req, res) {
  var key = req.params.key;
  var configuration = await store.getConfig(req.params.hash);
  var record = await store.get(req.params.hash, key);
  if (!record) {
    return res.redirect('/' + req.params.hash + '/configure');
  }
  record._key = key;
  var saved = calculator.savedCleanDate(record);
  res.render('edit-record', {
    hash: req.params.hash,
    record: record,
    savedDate: saved ? saved.format('YYYY-MM-DD') : '',
    travelEnabled: locationShown(configuration),
    showEmail: emailMode(configuration) !== 'off',
    error: req.query.error || null
  });
});

router.post("/:hash/record/edit/:key", requireAuth, async function(req, res) {
  var oldKey = req.params.key;
  var hash = req.params.hash;
  var record = req.body;

  var day = record.day;
  var month = record.month;
  var year = record.year;
  var from = cleanPlace(record.from);

  record.firstname = (record.firstname || '').trim();
  record.lastname = (record.lastname || '').trim();
  clearTravel(record);
  // The organizer's own date, only used to know their "today". Never stored.
  var today = calculator.today(record.localDate);
  delete record.localDate;

  // Use lowercase for key to match submit route
  var newKey = record.firstname.toLowerCase() + "_" + record.lastname.toLowerCase() + "_" + month + "-" + day + "-" + year;

  var configuration = await store.getConfig(hash);
  var old = await store.get(hash, oldKey);
  if (!old) {
    // Deleted or renamed since the page was opened.
    return res.redirect('/' + hash + '/configure');
  }

  // Same limit as on the page: today, or the saved date if that is later.
  var saved = calculator.savedCleanDate(old);
  var latest = saved && saved.isAfter(today) ? saved : today;
  if (!calculator.isValidCleanDate(year, month, day, latest)) {
    return res.redirect('/' + hash + '/record/edit/' + encodeURIComponent(oldKey) + '?error=invalid-date');
  }

  // Saving would replace the other person's record.
  if (newKey !== oldKey && await store.get(hash, newKey)) {
    return res.redirect('/' + hash + '/record/edit/' + encodeURIComponent(oldKey) + '?error=duplicate');
  }

  if (emailMode(configuration) === 'off') {
    // The form had no email field: keep what the record already had.
    delete record.email;
    if (old.email !== undefined) record.email = old.email;
  }

  if (!locationShown(configuration)) {
    // The form had no "from" field: keep what the record already had.
    copyTravel(old, record);
  } else if (from && old.from === from && hasCoordinates(old)) {
    // Same origin: reuse its coordinates, but recompute in case the venue moved.
    copyTravel(old, record);
    record.miles = milesTo(record, configuration);
  } else if (from) {
    await applyTravel(record, from, configuration, eventUrl(req, hash));
  }

  // Save first, so a failure never loses the record.
  var err = await store.save(hash, newKey, record);
  if (err) throw err;
  if (newKey !== oldKey) {
    await store.delete(hash, oldKey);
  }
  res.redirect('/' + hash + '/configure');
});

module.exports = router;
