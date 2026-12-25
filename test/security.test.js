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

// The organiser's edit address for a record.
async function editUrl(hash, key) {
    var row = (await store.list(hash)).find(function(item) { return item.key === key; });
    return '/' + hash + '/record/edit/' + row.id;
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
        "layer.route.stack[0].handle({ body: body, params: { hash: 'ev' }, get: function() {}, socket: {} }, { cookie: function() { process.exit(3); }, redirect: function() { process.exit(3); }, render: function() {} }); });" +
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

test('ten wrong passwords block that address only, for 15 minutes', async function(t) {
    t.mock.timers.enable({ apis: ['Date'], now: Date.now() });
    async function attempt(address, password) {
        return new Promise(function(resolve, reject) {
            var body = 'password=' + password;
            http.request({
                createConnection: connect, path: '/ev/configure/login', method: 'POST',
                headers: { 'Content-Type': 'application/x-www-form-urlencoded', 'Content-Length': body.length,
                    'CF-Connecting-IP': address, 'X-Forwarded-For': String(Math.random()) }
            }, function(res) { res.resume(); res.on('end', function() { resolve(res.statusCode); }); }).on('error', reject).end(body);
        });
    }
    for (var i = 0; i < 10; i++) assert.equal(await attempt('2001:db8:1:2::' + i, 'no'), 200);
    assert.equal(await attempt('2001:db8:1:2:ffff::1', 'pw'), 429);
    assert.equal(await attempt('2001:db8:1:3::1', 'pw'), 302);
    assert.equal(await attempt('192.0.2.1', 'pw'), 302);
    t.mock.timers.setTime(Date.now() + 15 * 60 * 1000 + 1);
    assert.equal(await attempt('2001:db8:1:2::1', 'pw'), 302);
});

test('a name with a percent sign can be edited', async function() {
    var cookie = (await login()).split(';')[0];
    for (var name of ['100%', 'a%20b']) {
        await request('POST', '/ev/submit', attendee({ firstname: name }));
        var url = await editUrl('ev', name + '_g_1-2-2010');
        assert.equal((await request('GET', url, null, cookie)).status, 200);
        assert.equal((await request('POST', url, attendee({ firstname: name, email: 'new@example.test' }), cookie)).status, 302);
        assert.equal((await store.get('ev', name + '_g_1-2-2010')).email, 'new@example.test');
    }
});

test('scripts in an event message are blocked by the page policy', async function() {
    var page = await request('GET', '/ev');
    assert.match(page.headers['content-security-policy'], /script-src 'self';/);
    for (var url of ['/ev', '/ev/total', '/ev/qr']) {
        var body = (await request('GET', url)).body;
        assert.doesNotMatch(body, /javascript:|<script(?! src="\/javascripts\/)/);
    }
});

test('a database failure gives an error page and keeps the record and the server', async function(t) {
    var cookie = (await login()).split(';')[0];
    await request('POST', '/ev/submit', attendee({ firstname: 'Keep' }));
    var logged = t.mock.method(console, 'error', function() {});
    var broken = ['getConfig', 'get', 'getAll', 'list', 'getById', 'export', 'delete', 'saveConfig'].map(function(method) {
        return t.mock.method(store, method, async function() { throw new Error('secret database detail'); });
    });
    for (var call of [
        ['GET', '/ev'], ['POST', '/ev/submit', attendee({ firstname: 'Z' })], ['GET', '/ev/total'], ['GET', '/ev/qr'],
        ['GET', '/ev/export'], ['GET', '/ev/configure'], ['POST', '/ev/configure/save', { title: 'x' }],
        ['POST', '/ev/record/delete', { key: 'k' }], ['GET', '/ev/record/edit/1'], ['POST', '/ev/record/edit/1', attendee()]
    ]) {
        var res = await request(call[0], call[1], call[2], cookie);
        assert.equal(res.status, 500, call.join(' '));
        assert.doesNotMatch(res.body, /secret database detail/);
    }
    assert.ok(logged.mock.callCount() >= 10);
    broken.forEach(function(mock) { mock.mock.restore(); });

    var save = t.mock.method(store, 'save', async function() { return new Error('disk full'); });
    var edit = await request('POST', await editUrl('ev', 'keep_g_1-2-2010'), attendee({ firstname: 'Moved' }), cookie);
    assert.equal(edit.status, 500);
    save.mock.restore();
    assert.ok(await store.get('ev', 'keep_g_1-2-2010'));
    assert.equal((await request('GET', '/ev')).status, 200);
});

test('an edit never replaces another record or brings back a deleted one', async function() {
    var cookie = (await login()).split(';')[0];
    await request('POST', '/ev/submit', attendee({ firstname: 'One', email: 'one@example.test' }));
    await request('POST', '/ev/submit', attendee({ firstname: 'Two', email: 'two@example.test' }));
    var one = await editUrl('ev', 'one_g_1-2-2010');
    var res = await request('POST', one, attendee({ firstname: 'Two', email: 'one@example.test' }), cookie);
    assert.equal(res.headers.location, one + '?error=duplicate');
    assert.match((await request('GET', res.headers.location, null, cookie)).body, /Nothing was changed/);
    assert.equal((await store.get('ev', 'two_g_1-2-2010')).email, 'two@example.test');
    assert.equal((await store.get('ev', 'one_g_1-2-2010')).email, 'one@example.test');

    res = await request('POST', '/ev/record/edit/999999', attendee({ firstname: 'Gone' }), cookie);
    assert.equal(res.headers.location, '/ev/configure');
    assert.equal(await store.get('ev', 'gone_g_1-2-2010'), null);
});

test('a database that is down at startup is set up once it is back', function() {
    var late = path.join(dir, 'late');
    var script = "var fs = require('fs'), store = require('./middleware/store');" +
        "(async function() {" +
        "var err = await store.save('ev', 'k', {}); if (!err) process.exit(3);" +
        "await store.getConfig('ev').then(function() { process.exit(4); }, function() {});" +
        "fs.mkdirSync(process.env.LATE); if (await store.getConfig('ev') !== null) process.exit(5);" +
        "process.exit(0); })().catch(function(e) { console.error(e); process.exit(6); });";
    var env = Object.assign({}, process.env, { LATE: late, TURSO_DATABASE_URL: 'file:' + path.join(late, 'x.db') });
    var run = spawnSync(process.execPath, ['-e', script], { cwd: path.join(__dirname, '..'), env: env });
    assert.equal(run.status, 0, String(run.stderr));
});

test('names and clean dates stay out of addresses and logs', async function(t) {
    var written = [];
    // Passed on, because the test runner reports through stdout too.
    var write = process.stdout.write;
    t.mock.method(process.stdout, 'write', function(text) {
        if (typeof text === 'string') written.push(text);
        return write.apply(process.stdout, arguments);
    });
    ['log', 'warn', 'error'].forEach(function(method) {
        t.mock.method(console, method, function() { written.push(Array.from(arguments).join(' ')); });
    });
    await store.saveConfig('private', { title: 'E', message: '' });
    await request('POST', '/private/submit', attendee({ firstname: 'Zebulon', year: '1987' }));
    await store.save('private', 'zebulon_x_2-31-1987', attendee({ firstname: 'Zebulon', lastname: 'X', month: '2', day: '31', year: '1987' }));
    var cookie = (await login()).split(';')[0];
    var list = await request('GET', '/private/configure', null, cookie);
    var links = list.body.match(/href="[^"]*"/g).concat(list.body.match(/action="[^"]*"/g));
    var url = await editUrl('private', 'zebulon_g_1-2-1987');
    assert.ok(links.indexOf('href="' + url + '"') !== -1);
    var page = await request('GET', url, null, cookie);
    links = links.concat(page.body.match(/action="[^"]*"/g));
    var bad = await request('POST', url, attendee({ firstname: 'Zebulon', month: '2', day: '31' }), cookie);
    links.push(bad.headers.location);
    // Saving without a change of name keeps the address valid.
    await request('POST', url, attendee({ firstname: 'Zebulon', year: '1987', email: 'z@example.test' }), cookie);
    assert.equal(await editUrl('private', 'zebulon_g_1-2-1987'), url);
    await request('POST', '/private/record/delete', { key: 'zebulon_g_1-2-1987' }, cookie);
    await request('GET', '/private/total');
    t.mock.restoreAll();

    assert.ok(written.join('\n').includes('Skipping a record'));
    assert.ok(written.join('\n').includes(url));
    assert.doesNotMatch(written.join('\n'), /zebulon|1987/i);
    assert.doesNotMatch(links.join('\n'), /zebulon|1987/i);
});

test('an edit address only works for its own event', async function() {
    var cookie = (await login()).split(';')[0];
    await request('POST', '/ev/submit', attendee({ firstname: 'Own' }));
    var id = (await editUrl('ev', 'own_g_1-2-2010')).split('/').pop();
    for (var url of ['/private/record/edit/' + id, '/ev/record/edit/own_g_1-2-2010', '/ev/record/edit/1e3', '/ev/record/edit/0']) {
        assert.match((await request('GET', url, null, cookie)).headers.location, /\/configure$/);
    }
});
