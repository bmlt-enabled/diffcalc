// The attendee form's Total time and QR code links: in the header menu and in
// the buttons under the form. The stylesheet shows one of the two.
var test = require('node:test');
var assert = require('node:assert/strict');
var path = require('node:path');
var ejs = require('ejs');

function render(view, locals) {
    return ejs.renderFile(path.join(__dirname, '..', 'views', view + '.ejs'), locals);
}

function links(html) {
    return Array.from(html.matchAll(/<a [^>]*href="([^"]*)"[^>]*>([^<]*)<\/a>/g), function(m) {
        return [m[1], m[2]];
    });
}

var EXPECTED = [['/abc/total', 'Total time'], ['/abc/qr', 'QR code']];

test('attendee form: the menu and the buttons link to the same event pages', async function() {
    var html = await render('index', {
        hash: 'abc', configuration: { title: 'Event' }, error: null, emailMode: 'off', travelEnabled: false
    });
    var menu = html.match(/<details class="menu"[^]*?<\/details>/)[0];
    var buttons = html.match(/<nav class="event-nav"[^]*?<\/nav>/)[0];

    assert.deepEqual(links(menu), EXPECTED);
    assert.deepEqual(links(buttons), EXPECTED);
    assert.match(menu, /<summary[^>]*>\s*<span class="visually-hidden">Menu<\/span>/);
});

test('pages that pass no menu get the plain header', async function() {
    var html = await render('partials/masthead', {});
    assert.match(html, /CleanTime/);
    assert.doesNotMatch(html, /<details|<nav|<a /);
});
