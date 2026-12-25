// Organiser login, export, redirects and hostile input, through the real routes.
var test = require('node:test');
var assert = require('node:assert/strict');
var crypto = require('crypto');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var { spawnSync } = require('child_process');
var { duplexPair } = require('stream');

var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diffcalc-test-'));
process.env.TURSO_DATABASE_URL = 'file:' + path.join(dir, 'test.db');
process.env.CONFIGURE_PASSWORD = 'pw';
process.env.NODE_ENV = 'test';
delete process.env.COOKIE_SECRET;

var app = require('../app');
var store = require('../middleware/store');
var server = http.createServer(app);

test.after(function() {
    fs.rmSync(dir, { recursive: true, force: true });
});

function connect() {
    var pair = duplexPair();
    server.emit('connection', pair[0]);
    return pair[1];
}

// A real HTTP request through the app's server. Never follows redirects.
function request(method, urlPath, form, cookie) {
    return new Promise(function(resolve, reject) {
        var body = form ? new URLSearchParams(form).toString() : '';
        var req = http.request({
            createConnection: connect,
            path: urlPath,
            method: method,
            headers: Object.assign(
                { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': Buffer.byteLength(body) },
                cookie ? { Cookie: cookie } : {}
            )
        }, function(res) {
            var chunks = [];
            res.on('data', function(c) { chunks.push(c); });
            res.on('end', function() {
                resolve({ status: res.statusCode, headers: res.headers, body: Buffer.concat(chunks).toString() });
            });
        });
        req.on('error', reject);
        req.end(body);
    });
}


async function login() {
    var res = await request('POST', '/ev/configure/login', { password: 'pw' });
    return res.headers['set-cookie'][0];
}

function attendee(fields) {
    return Object.assign({ firstname: 'Ann', lastname: 'G', month: '1', day: '2', year: '2010', email: 'ann@example.test' }, fields);
}

test.before(async function() {
    await store.saveConfig('ev', { title: 'E', message: '' });
});

test('a cookie signed with the old public key is refused', async function() {
    for (var value of ['authenticated', String(Date.now() + 1e9)]) {
        var mac = crypto.createHmac('sha256', 'diffcalc-secret-key').update(value).digest('base64').replace(/=+$/, '');
        var cookie = 'configureAuth=' + encodeURIComponent('s:' + value + '.' + mac);
        var res = await request('GET', '/ev/configure', null, cookie);
        assert.equal(res.headers.location, '/ev/configure/login');
    }
});

test('a login works, is not sent cross-site, and ends after a day', async function(t) {
    var setCookie = await login();
    assert.match(setCookie, /HttpOnly; SameSite=Lax/);
    var cookie = setCookie.split(';')[0];
    assert.equal((await request('GET', '/ev/configure', null, cookie)).status, 200);
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() + 25 * 60 * 60 * 1000 });
    assert.equal((await request('GET', '/ev/configure', null, cookie)).status, 302);
});

test('the export needs a login', async function() {
    assert.equal((await request('POST', '/ev/submit', attendee())).status, 200);
    var anonymous = await request('GET', '/ev/export');
    assert.equal(anonymous.status, 302);
    assert.doesNotMatch(anonymous.body, /example\.test/);
    var cookie = (await login()).split(';')[0];
    assert.match((await request('GET', '/ev/export', null, cookie)).body, /ann@example\.test/);
});

test('an attendee\'s name is never put in an inline script', async function() {
    await request('POST', '/ev/submit', attendee({ firstname: "x');alert(1);//" }));
    var page = await request('GET', '/ev/configure', null, (await login()).split(';')[0]);
    assert.doesNotMatch(page.body, /\son[a-z]+=/i);
    assert.match(page.body, /data-confirm="[^"]*x&#39;\);alert\(1\)/);
});

test('without CONFIGURE_PASSWORD nobody can log in', function() {
    var script = "var r = require('./routes/index');" +
        "var layer = r.stack.find(function(l) { return l.route && l.route.path === '/:hash/configure/login' && l.route.methods.post; });" +
        "[{}, { password: '' }, { password: 'undefined' }].forEach(function(body) {" +
        "layer.route.stack[0].handle({ body: body, params: { hash: 'ev' } }, { cookie: function() { process.exit(3); }, redirect: function() { process.exit(3); }, render: function() {} }); });" +
        "process.exit(0);";
    var env = Object.assign({}, process.env);
    delete env.CONFIGURE_PASSWORD;
    var run = spawnSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), env: env });
    assert.equal(run.status, 0, String(run.stderr));
});

test('an event address can\'t redirect to another site', async function() {
    for (var url of ['/%2Fevil.example/configure', '/%5Cevil.example/configure', '/%2Fevil.example/configure/logout']) {
        var res = await request('GET', url);
        assert.equal(res.status, 404);
        assert.equal(res.headers.location, undefined);
    }
});

test('repeated, missing and oversized fields don\'t reach the database', async function() {
    var cookie = (await login()).split(';')[0];
    assert.equal((await request('POST', '/ev/record/delete', [['key', 'a'], ['key', 'b']], cookie)).status, 400);
    assert.equal((await request('POST', '/ev/record/delete', {}, cookie)).status, 302);
    assert.equal((await request('POST', '/ev/submit', attendee({ firstname: 'A'.repeat(51) }))).status, 400);
    assert.equal((await request('POST', '/no-such-event/submit', attendee())).status, 404);
});

test('only known fields are stored, and one date has one spelling', async function() {
    var junk = 'x'.repeat(20000);
    await request('POST', '/ev/submit', attendee({ firstname: 'Bea', month: ' '.repeat(20000) + '01', junk: junk, _key: 'k', miles: '9' }));
    var record = await new Promise(function(resolve) { store.get('ev', 'bea_g_1-2-2010', resolve); });
    assert.deepEqual(record, { firstname: 'Bea', lastname: 'G', day: '2', month: '1', year: '2010', email: 'ann@example.test' });
    var again = await request('POST', '/ev/submit', attendee({ firstname: 'Bea' }));
    assert.equal(again.headers.location, '/ev?error=duplicate');
});

test('impossible years and empty submissions are sent back', async function() {
    for (var form of [attendee({ year: '-5000' }), attendee({ year: '1899' }), {}]) {
        assert.equal((await request('POST', '/ev/submit', form)).headers.location, '/ev?error=invalid-date');
    }
});
