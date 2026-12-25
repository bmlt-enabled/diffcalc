var crypto = require('crypto');
var express = require('express');
var path = require('path');
var favicon = require('serve-favicon');
var logger = require('morgan');
var cookieParser = require('cookie-parser');
var bodyParser = require('body-parser');

var routes = require('./routes/index');
var users = require('./routes/users');

var app = express();

// view engine setup
app.set('views', path.join(__dirname, 'views'));
app.set('view engine', 'ejs');

// uncomment after placing your favicon in /public
// app.use(favicon(path.join(__dirname, 'public', 'favicon.ico')));
app.use(logger('dev'));
// Only the app's own script files run. Organisers can put HTML in an event's
// message, and this keeps a script in there from running.
app.disable('x-powered-by');
app.use(function(req, res, next) {
  res.set({
    'Content-Security-Policy': "script-src 'self'; object-src 'none'; base-uri 'none'; form-action 'self'",
    'X-Content-Type-Options': 'nosniff'
  });
  next();
});
app.use(bodyParser.urlencoded({ extended: false }));
// Every form field is sent once, as text. A repeated field would arrive as an
// array, which the routes and the database don't expect.
app.use(function(req, res, next) {
  var body = req.body || {};
  var valid = Object.keys(body).every(function(field) { return typeof body[field] === 'string'; });
  if (!valid) {
    return res.status(400).send('Bad request');
  }
  req.body = body;
  next();
});
// Signs the organiser login cookie. Without COOKIE_SECRET a random key is used,
// so organisers have to sign in again after every restart.
app.use(cookieParser(process.env.COOKIE_SECRET || crypto.randomBytes(32).toString('hex')));
app.use(express.static(path.join(__dirname, 'public')));

// Homepage
app.get('/', function(req, res) {
  res.render('home');
});

// Health check endpoint for Render
app.get('/health', function(req, res) {
  res.status(200).send('OK');
});

app.use('/', routes);
app.use('/users', users);

// catch 404 and forward to error handler
app.use(function(req, res, next) {
  res.status(404).send("No one lives here yet!");
});

// error handlers

// development error handler
// will print stacktrace
if (app.get('env') === 'development') {
  app.use(function(err, req, res, next) {
    res.status(err.status || 500);
    res.render('error', {
      message: err.message,
      error: err
    });
  });
}

// production error handler
// no stacktraces leaked to user
app.use(function(err, req, res, next) {
  var status = err.status || 500;
  if (status >= 500) {
    console.error(err);
  }
  res.status(status);
  res.render('error', {
    // A server error's own message can describe the database.
    message: status >= 500 ? 'Something went wrong. Please try again.' : err.message,
    error: {}
  });
});


module.exports = app;
