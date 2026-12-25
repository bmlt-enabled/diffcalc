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
var router = express.Router();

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
  var all = await new Promise(function(resolve) { store.getAll(hash, resolve); });
  var keys = Object.keys(all || {});
  for (var i = 0; i < keys.length; i++) {
    var record = JSON.parse(all[keys[i]]);
    if (!hasCoordinates(record)) continue;
    if (Number.isFinite(configuration.venueLat) && Number.isFinite(configuration.venueLon)) {
      record.miles = milesTo(record, configuration);
    } else {
      delete record.miles;
    }
    await store.save(hash, keys[i], record);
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

router.get('/:hash', function(req, res, next) {
  store.getConfig(req.params.hash, function(configuration) {
    if (configuration) {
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
    } else {
      res.send(404);
    }
  });
});

router.post("/:hash/submit", function(req, res, next) {
  // get the data
  var day = req.body["day"];
  var month = req.body["month"];
  var year = req.body["year"];
  var firstname = req.body["firstname"].trim();
  var lastname = req.body["lastname"].trim();
  var allFields = req.body;

  // The form's own limits are lower or equal; this stops oversized records.
  if (firstname.length > 50 || lastname.length > 50 || String(allFields.email || '').length > 254) {
    return res.status(400).send('Bad request');
  }

  // Update allFields with trimmed values
  allFields.firstname = firstname;
  allFields.lastname = lastname;
  // Travel fields are derived server-side; never trust posted values.
  clearTravel(allFields);
  // City, State / Province and Country are stored only as the combined "from".
  var postedPlace = {};
  travelFrom.POSTED_FIELDS.forEach(function(field) {
    postedPlace[field] = allFields[field];
    delete allFields[field];
  });

  // The visitor's own date, only used to know their "today". Never stored.
  var today = calculator.today(allFields.localDate);
  delete allFields.localDate;

  var hash = req.params.hash;

  if (!calculator.isValidCleanDate(year, month, day, today)) {
    return res.redirect('/' + hash + '?error=invalid-date');
  }

  // Use lowercase for key to make duplicate check case-insensitive
  var key = firstname.toLowerCase() + "_" + lastname.toLowerCase() + "_" + month + "-" + day + "-" + year;

  store.getConfig(hash, function(configuration) {
    if (!configuration) {
      return res.status(404).send('No one lives here yet!');
    }
    var askEmail = emailMode(configuration);
    var askLocation = locationShown(configuration);
    var email = typeof req.body.email === 'string' ? req.body.email.trim() : '';

    if (askEmail === 'off') {
      delete allFields.email;
    } else {
      allFields.email = email;
    }

    // The browser enforces these too; check again in case it didn't.
    if (askEmail === 'required' && !email) {
      return res.redirect('/' + hash + '?error=email-required');
    }
    var from = '';
    if (askLocation) {
      var place = travelFrom.readLocation(postedPlace, locationMode(configuration));
      if (place.error) {
        return res.redirect('/' + hash + '?error=' + place.error);
      }
      from = cleanPlace(place.from);
    }

    // Check for duplicate before saving
    store.get(hash, key, async function(existing) {
      if (existing) {
        // Duplicate found - redirect back with error message
        return res.redirect('/' + hash + '?error=duplicate');
      }

      // No duplicate - calculate and save. A required location that can't be
      // found still saves: the clean time matters more than the distance.
      var calculated = calculator.calculate(year, month, day, today);
      if (from && askLocation) {
        await applyTravel(allFields, from, configuration, eventUrl(req, hash));
      }
      store.save(hash, key, allFields, function(err) {
        if (err) {
          return res.redirect('/' + hash + '?error=save-failed');
        }
        res.render('submitted', { hash: hash, allFields: allFields, calculated: calculated });
      });
    });
  });
});

router.get("/:hash/total", function(req, res, next) {
  store.getConfig(req.params.hash, function(configuration) {
    store.getAll(req.params.hash, function(results) {
      var total = calculator.grandTotal(results);
      // This page is projected in the room: the view gets places and counts,
      // never the records themselves.
      var map = locationShown(configuration)
        ? travelMap.build(travelMap.originsFrom(results), { lat: configuration.venueLat, lon: configuration.venueLon })
        : null;

      res.render('total', {
        total: total,
        map: map,
        travelEnabled: geo.isEnabled() && locationMode(configuration) !== 'off'
      });
    });
  });
});

router.get("/:hash/export", requireAuth, function(req, res, next) {
  store.export(req.params.hash, function(results) {
    if (results != null) {
      res.writeHead(200, {
        'Content-Type': 'application/force-download',
        'Content-disposition': 'attachment; filename=emails.txt'
      });
      res.end(results);
    } else {
      res.send(404);
    }
  });
});

router.get("/:hash/qr", function(req, res, next) {
  var formUrl = 'https://' + req.get('host') + '/' + req.params.hash;
  store.getConfig(req.params.hash, function(configuration) {
    if (configuration) {
      qrcode.generate(formUrl, function(qrCodeDataUrl) {
        if (qrCodeDataUrl) {
          res.render('qr-code', {
            hash: req.params.hash,
            qrCodeUrl: qrCodeDataUrl,
            formUrl: formUrl,
            configuration: configuration
          });
        } else {
          res.status(500).send("Error generating QR code");
        }
      });
    } else {
      res.send(404);
    }
  });
});

// Login page for configure
router.get("/:hash/configure/login", function(req, res, next) {
  res.render('configure-login', { hash: req.params.hash, error: null });
});

router.post("/:hash/configure/login", function(req, res, next) {
  if (passwordMatches(req.body.password)) {
    res.cookie('configureAuth', String(Date.now() + LOGIN_MS), {
      signed: true,
      httpOnly: true,
      sameSite: 'lax',
      secure: process.env.NODE_ENV === 'production',
      maxAge: LOGIN_MS
    });
    res.redirect('/' + req.params.hash + '/configure');
  } else {
    res.render('configure-login', { hash: req.params.hash, error: 'Invalid password' });
  }
});

router.get("/:hash/configure/logout", function(req, res, next) {
  res.clearCookie('configureAuth');
  res.redirect('/' + req.params.hash);
});

function renderConfigure(req, res, configuration, venueError) {
  store.getAll(req.params.hash, function(datesResults) {
    var records = [];

    if (datesResults) {
      Object.keys(datesResults).forEach(function(key) {
        var record = JSON.parse(datesResults[key]);
        record._key = key;
        records.push(record);
      });
    }

    res.render('configure', {
      hash: req.params.hash,
      configuration: configuration,
      records: records,
      travelEnabled: geo.isEnabled(),
      venueError: venueError || null
    });
  });
}

router.get("/:hash/configure", requireAuth, function(req, res, next) {
  store.getConfig(req.params.hash, function(configuration) {
    renderConfigure(req, res, configuration, null);
  });
});

router.post("/:hash/configure/save", requireAuth, function(req, res, next) {
  var hash = req.params.hash;
  var title = req.body.title;
  var message = req.body.message;
  var modes = {
    emailMode: postedMode(req.body.emailMode),
    // Only on the form when the travel feature is on; undefined keeps it.
    locationMode: postedMode(req.body.locationMode)
  };

  if (!geo.isEnabled()) {
    // Feature off: leave any stored venue untouched.
    var settings = Object.assign({ title: title, message: message }, modes);
    return store.saveConfig(hash, settings, function() {
      res.redirect('/' + hash + '/configure');
    });
  }

  var venueText = cleanPlace(req.body.venue);

  store.getConfig(hash, async function(existing) {
    var oldLabel = (existing && existing.venueLabel) || '';
    var venue; // undefined keeps the stored venue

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

    var settings = Object.assign({ title: title, message: message, venue: venue }, modes);
    store.saveConfig(hash, settings, async function() {
      if (venue !== undefined) {
        await recalculateMiles(hash, { venueLat: venue.lat, venueLon: venue.lon });
      }
      res.redirect('/' + hash + '/configure');
    });
  });
});

router.post("/:hash/record/delete", requireAuth, function(req, res, next) {
  var key = req.body.key || '';
  store.delete(req.params.hash, key, function(result) {
    res.redirect('/' + req.params.hash + '/configure');
  });
});

router.get("/:hash/record/edit/:key", requireAuth, function(req, res, next) {
  var key = decodeURIComponent(req.params.key);
  store.getConfig(req.params.hash, function(configuration) {
    store.get(req.params.hash, key, function(record) {
      if (record) {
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
      } else {
        res.redirect('/' + req.params.hash + '/configure');
      }
    });
  });
});

router.post("/:hash/record/edit/:key", requireAuth, function(req, res, next) {
  var oldKey = decodeURIComponent(req.params.key);
  var hash = req.params.hash;

  var day = req.body["day"];
  var month = req.body["month"];
  var year = req.body["year"];
  var firstname = req.body["firstname"].trim();
  var lastname = req.body["lastname"].trim();

  var from = cleanPlace(req.body["from"]);

  // Update req.body with trimmed values
  req.body.firstname = firstname;
  req.body.lastname = lastname;
  clearTravel(req.body);
  // The organizer's own date, only used to know their "today". Never stored.
  var today = calculator.today(req.body.localDate);
  delete req.body.localDate;

  // Use lowercase for key to match submit route
  var newKey = firstname.toLowerCase() + "_" + lastname.toLowerCase() + "_" + month + "-" + day + "-" + year;

  store.getConfig(hash, function(configuration) {
    store.get(hash, oldKey, async function(old) {
      // Same limit as on the page: today, or the saved date if that is later.
      var saved = calculator.savedCleanDate(old);
      var latest = saved && saved.isAfter(today) ? saved : today;
      if (!calculator.isValidCleanDate(year, month, day, latest)) {
        return res.redirect('/' + hash + '/record/edit/' + encodeURIComponent(oldKey) + '?error=invalid-date');
      }

      var record = req.body;

      if (emailMode(configuration) === 'off') {
        // The form had no email field: keep what the record already had.
        delete record.email;
        if (old && old.email !== undefined) record.email = old.email;
      }

      if (!locationShown(configuration)) {
        // The form had no "from" field: keep what the record already had.
        copyTravel(old, record);
      } else if (from && old && old.from === from && hasCoordinates(old)) {
        // Same origin: reuse its coordinates, but recompute in case the venue moved.
        copyTravel(old, record);
        record.miles = milesTo(record, configuration);
      } else if (from) {
        await applyTravel(record, from, configuration, eventUrl(req, hash));
      }

      // Delete old record first, then save with new key
      store.delete(hash, oldKey, function() {
        store.save(hash, newKey, record, function() {
          res.redirect('/' + hash + '/configure');
        });
      });
    });
  });
});

module.exports = router;
