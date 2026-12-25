// Asks before sending a form that has a data-confirm message. The message can
// hold text attendees typed, so it must stay data: never put it in an inline
// onsubmit handler, where it would run as code.
document.addEventListener('submit', function(event) {
    var message = event.target.getAttribute('data-confirm');
    if (message && !window.confirm(message)) {
        event.preventDefault();
    }
});
