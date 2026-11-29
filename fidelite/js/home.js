/* "/" → the saved card if this phone has one, otherwise the sign-up page. */
(function () {
  var tok = null;
  try { tok = window.localStorage.getItem('card_token'); } catch (e) { /* ignore */ }
  window.location.replace(tok && /^[A-Za-z0-9_-]{43}$/.test(tok) ? '/card/#' + tok : '/join/');
})();
