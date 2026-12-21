var express = require('express');
var store = require('../middleware/store');
var calculator = require('../middleware/calculator');
var qrcode = require('../middleware/qrcode');
var geo = require('../middleware/geo');
var router = express.Router();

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

// Middleware to check if user is authenticated for configure routes
function requireAuth(req, res, next) {
  if (req.signedCookies.configureAuth === 'authenticated') {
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
        travelEnabled: venueReady(configuration),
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
  var from = cleanPlace(req.body["from"]);

  // Update allFields with trimmed values
  allFields.firstname = firstname;
  allFields.lastname = lastname;
  // Travel fields are derived server-side; never trust posted values.
  clearTravel(allFields);

  var hash = req.params.hash;

  if (!calculator.isValidCleanDate(year, month, day)) {
    return res.redirect('/' + hash + '?error=invalid-date');
  }

  // Use lowercase for key to make duplicate check case-insensitive
  var key = firstname.toLowerCase() + "_" + lastname.toLowerCase() + "_" + month + "-" + day + "-" + year;

  // Check for duplicate before saving
  store.get(hash, key, function(existing) {
    if (existing) {
      // Duplicate found - redirect back with error message
      res.redirect('/' + hash + '?error=duplicate');
    } else {
      // No duplicate - calculate and save
      var calculated = calculator.calculate(year, month, day);
      store.getConfig(hash, async function(configuration) {
        if (from && venueReady(configuration)) {
          await applyTravel(allFields, from, configuration, eventUrl(req, hash));
        }
        store.save(hash, key, allFields, function(err) {
          if (err) {
            return res.redirect('/' + hash + '?error=save-failed');
          }
          res.render('submitted', { hash: hash, allFields: allFields, calculated: calculated });
        });
      });
    }
  });
});

router.get("/:hash/total", function(req, res, next) {
  store.getAll(req.params.hash, function(results) {
    var total = calculator.grandTotal(results);

    res.render('total', { total: total, travelEnabled: geo.isEnabled() } );
  });
});

router.get("/:hash/export", function(req, res, next) {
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
  if (req.body.password === CONFIGURE_PASSWORD) {
    res.cookie('configureAuth', 'authenticated', { signed: true, httpOnly: true, maxAge: 24 * 60 * 60 * 1000 });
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

  if (!geo.isEnabled()) {
    // Feature off: leave any stored venue untouched.
    return store.saveConfig(hash, { title: title, message: message }, function() {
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
      venue = { label: null, address: null, lat: null, lon: null };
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
        return renderConfigure(req, res, typed, 'not-found');
      }
      venue = { label: venueText, address: place.address, lat: place.lat, lon: place.lon };
    }

    store.saveConfig(hash, { title: title, message: message, venue: venue }, async function() {
      if (venue !== undefined) {
        await recalculateMiles(hash, { venueLat: venue.lat, venueLon: venue.lon });
      }
      res.redirect('/' + hash + '/configure');
    });
  });
});

router.post("/:hash/record/delete", requireAuth, function(req, res, next) {
  var key = req.body.key;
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
        res.render('edit-record', {
          hash: req.params.hash,
          record: record,
          travelEnabled: venueReady(configuration),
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

  if (!calculator.isValidCleanDate(year, month, day)) {
    return res.redirect('/' + hash + '/record/edit/' + encodeURIComponent(oldKey) + '?error=invalid-date');
  }

  // Use lowercase for key to match submit route
  var newKey = firstname.toLowerCase() + "_" + lastname.toLowerCase() + "_" + month + "-" + day + "-" + year;

  store.getConfig(hash, function(configuration) {
    store.get(hash, oldKey, async function(old) {
      var record = req.body;

      if (!venueReady(configuration)) {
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
