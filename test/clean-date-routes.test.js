// End-to-end: whose "today" the submit and edit routes check against, with
// the server's clock set. Same throwaway setup as travel-from-routes.test.js.
var test = require('node:test');
var assert = require('node:assert/strict');
var fs = require('fs');
var os = require('os');
var path = require('path');
var http = require('http');
var { duplexPair } = require('stream');

var dir = fs.mkdtempSync(path.join(os.tmpdir(), 'diffcalc-test-'));
process.env.TURSO_DATABASE_URL = 'file:' + path.join(dir, 'test.db');
process.env.CONFIGURE_PASSWORD = 'pw';
process.env.NODE_ENV = 'test';
delete process.env.GEO_API_URL;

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

function saveConfig(hash, config) {
    return new Promise(function(resolve) { store.saveConfig(hash, config, resolve); });
}

function getRecord(hash, key) {
    return new Promise(function(resolve) { store.get(hash, key, resolve); });
}

// The organiser's edit address for a record.
async function editUrl(hash, key) {
    var row = (await store.list(hash)).find(function(item) { return item.key === key; });
    return '/' + hash + '/record/edit/' + row.id;
}

function serverAt(t, local) {
    t.mock.timers.enable({ apis: ['Date'], now: new Date(local) });
}

function attendee(date, localDate) {
    var parts = date.split('-');
    var form = { firstname: 'Ann', lastname: 'G', year: parts[0], month: parts[1], day: parts[2] };
    if (localDate !== undefined) form.localDate = localDate;
    return form;
}

function selected(html, id) {
    var select = html.match(new RegExp('<select[^>]*id="' + id + '"[^]*?</select>'))[0];
    return (select.match(/<option value="([^"]*)" selected>/) || [])[1];
}

function selectedDate(html) {
    return [selected(html, 'year'), selected(html, 'month'), selected(html, 'day')].join('-');
}

async function login(hash) {
    var res = await request('POST', '/' + hash + '/configure/login', { password: 'pw' });
    return res.headers['set-cookie'].map(function(c) { return c.split(';')[0]; }).join('; ');
}

test('without JavaScript the form starts on the server\'s today', async function(t) {
    serverAt(t, '2027-03-05T12:00:00');
    await saveConfig('nojs', { title: 'E', message: '' });
    var page = await request('GET', '/nojs');
    assert.equal(selectedDate(page.body), '2027-3-5');

    var res = await request('POST', '/nojs/submit', attendee('2027-3-5', ''));
    assert.equal(res.status, 200);
    assert.ok(!('localDate' in await getRecord('nojs', 'ann_g_3-5-2027')));
});

test('a visitor ahead of the server can submit their today; it is counted from their date', async function(t) {
    serverAt(t, '2026-12-31T23:00:00');
    await saveConfig('ahead', { title: 'E', message: '' });
    var res = await request('POST', '/ahead/submit', attendee('2027-1-1', '2027-01-01'));
    assert.equal(res.status, 200);
    assert.match(res.body, /class="figure">0</);
    assert.ok(!('localDate' in await getRecord('ahead', 'ann_g_1-1-2027')));

    res = await request('POST', '/ahead/submit', attendee('2026-12-31', '2027-01-01'));
    assert.match(res.body, /class="figure">1</);
});

test('future dates are rejected, whatever local date is posted', async function(t) {
    serverAt(t, '2026-12-22T12:00:00');
    await saveConfig('future', { title: 'E', message: '' });
    var cases = [
        ['2026-12-23', undefined], ['2026-12-23', 'nonsense'], ['2026-12-25', '2026-12-25'],
        ['2026-12-24', '2026-12-23'], ['2026-12-22', '2026-12-21'] // visitor behind the server
    ];
    for (var i = 0; i < cases.length; i++) {
        var res = await request('POST', '/future/submit', attendee(cases[i][0], cases[i][1]));
        assert.equal(res.headers.location, '/future?error=invalid-date', cases[i].join(' / '));
    }
});

test('editing keeps a saved date that is ahead of the organizer, and nothing later', async function(t) {
    serverAt(t, '2026-12-31T23:00:00');
    await saveConfig('edit', { title: 'E', message: '' });
    await request('POST', '/edit/submit', attendee('2027-1-1', '2027-01-01'));
    var cookie = await login('edit');
    var url = await editUrl('edit', 'ann_g_1-1-2027');

    var page = await request('GET', url, null, cookie);
    assert.equal(selectedDate(page.body), '2027-1-1');
    assert.match(page.body, /data-saved-date="2027-01-01"/);

    var res = await request('POST', url, attendee('2027-1-2', '2026-12-31'), cookie);
    assert.equal(res.headers.location, url + '?error=invalid-date');

    res = await request('POST', url, Object.assign(attendee('2027-1-1', '2026-12-31'), { firstname: 'Anna' }), cookie);
    assert.equal(res.headers.location, '/edit/configure');
    var record = await getRecord('edit', 'anna_g_1-1-2027');
    assert.equal(record.firstname, 'Anna');
    assert.ok(!('localDate' in record));
});

test('editing an older record has the same limit as the form', async function(t) {
    serverAt(t, '2026-12-22T12:00:00');
    await saveConfig('old', { title: 'E', message: '' });
    await request('POST', '/old/submit', attendee('2015-6-30'));
    var cookie = await login('old');
    var url = await editUrl('old', 'ann_g_6-30-2015');
    assert.equal(selectedDate((await request('GET', url, null, cookie)).body), '2015-6-30');

    var res = await request('POST', url, attendee('2026-12-22', '2026-12-21'), cookie);
    assert.equal(res.headers.location, url + '?error=invalid-date');
    res = await request('POST', url, attendee('2026-12-22', '2026-12-22'), cookie);
    assert.equal(res.headers.location, '/old/configure');
});
