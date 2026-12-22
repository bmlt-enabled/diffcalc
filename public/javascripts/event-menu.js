// The header menu is a <details>, so it opens, closes and works by keyboard
// without this script. This adds the ways out people expect of a menu:
// Escape, a tap outside, and moving focus past it.
document.addEventListener('DOMContentLoaded', function() {
    var menu = document.getElementById('event-menu');
    if (!menu) {
        return;
    }

    function close() {
        menu.open = false;
    }

    document.addEventListener('keydown', function(event) {
        if (event.key === 'Escape' && menu.open) {
            // Focus on a link inside would be lost when the links are hidden.
            if (menu.contains(document.activeElement)) {
                menu.querySelector('summary').focus();
            }
            close();
        }
    });

    // Not click: iOS doesn't send it for taps on plain page background.
    document.addEventListener('pointerdown', function(event) {
        if (!menu.contains(event.target)) {
            close();
        }
    });

    menu.addEventListener('focusout', function(event) {
        if (event.relatedTarget && !menu.contains(event.relatedTarget)) {
            close();
        }
    });

    // Back can restore the page as it was left, with the menu open.
    window.addEventListener('pagehide', close);
});
