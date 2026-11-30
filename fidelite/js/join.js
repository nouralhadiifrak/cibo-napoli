/* Sign-up: phone (Moroccan mobile, unique), first name, optional e-mail, optional consent (unchecked). */
(function () {
  'use strict';
  var A = window.App, $ = function (id) { return document.getElementById(id); };

  function renderIntro() {
    $('intro').textContent = A.t('join_intro', { n: A.C.loyalty.stampsRequired, reward: A.reward() });
  }
  renderIntro();
  document.addEventListener('langchange', renderIntro);

  var saved = A.store.get('card_token');
  if (saved && A.tokenFrom(saved)) $('have-card').hidden = false;

  // Same rule as the database (private.normalize_phone): 06/07 + 8 digits, +212 / 00212 accepted.
  function normalizePhone(p) {
    var d = String(p || '').replace(/[\s.\-()\/]/g, '');
    if (/^00212/.test(d)) d = '+212' + d.slice(5);
    else if (/^212\d{9}$/.test(d)) d = '+' + d;
    else if (/^0\d{9}$/.test(d)) d = '+212' + d.slice(1);
    else if (/^\+2120\d{9}$/.test(d)) d = '+212' + d.slice(5);
    return /^\+212[67]\d{8}$/.test(d) ? d : null;
  }

  function showError(key) {
    var e = $('err');
    e.textContent = A.t(key);
    e.hidden = false;
    e.scrollIntoView({ block: 'center', behavior: 'smooth' });
  }

  $('join-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    $('err').hidden = true;
    var phone = normalizePhone($('phone').value);
    var name = $('first_name').value.trim();
    var email = $('email').value.trim();
    if (!phone) { $('phone').focus(); return showError('err_invalid_phone'); }
    if (!name || /[<>{}\[\]\\\/@0-9]/.test(name)) { $('first_name').focus(); return showError('err_invalid_name'); }
    if (email && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) { $('email').focus(); return showError('err_invalid_email'); }

    var btn = $('submit');
    btn.disabled = true;
    btn.textContent = A.t('loading');
    A.rpc('register_customer', {
      p_phone: phone, p_first_name: name, p_email: email || null,
      p_consent: $('consent').checked, p_website: $('website').value || null
    }).then(function (r) {
      if (r && r.ok && r.token) {
        A.store.set('card_token', r.token);
        window.location.replace('/card/#' + r.token);
        return;
      }
      var key = 'err_' + ((r && r.error) || '');
      showError(window.I18N.fr[key] ? key : 'error_generic');
    }).catch(function (e) {
      showError(e && e.status ? 'error_generic' : 'error_network');
    }).then(function () {
      btn.disabled = false;
      btn.textContent = A.t('join_submit');
    });
  });
})();
