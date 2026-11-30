/* Customer card: reads ONE card with its secret token (from the URL #… or this phone's storage). */
(function () {
  'use strict';
  var A = window.App, $ = function (id) { return document.getElementById(id); };
  var token = A.tokenFrom(window.location.hash) || A.tokenFrom(A.store.get('card_token'));
  var data = null, lastStamps = null, timer = null;

  if (!token) { window.location.replace('/join/'); return; }
  A.store.set('card_token', token);
  if (A.tokenFrom(window.location.hash) !== token) history.replaceState(null, '', '/card/#' + token);

  var isIOS = /iphone|ipad|ipod/i.test(navigator.userAgent) || (navigator.platform === 'MacIntel' && navigator.maxTouchPoints > 1);
  var standalone = window.matchMedia('(display-mode: standalone)').matches || navigator.standalone === true;
  // iPhone keeps home-screen apps' storage apart from Safari: without a manifest, "Add to Home Screen" saves THIS
  // address (with the token), so the icon always opens the right card.
  if (isIOS) { var ml = $('manifest-link'); if (ml) ml.remove(); }

  function show(id) {
    ['loading', 'not-found', 'net-error', 'card'].forEach(function (x) { $(x).hidden = x !== id; });
  }

  function reward() {
    if (!data) return A.reward();
    return (A.lang() === 'ar' ? data.reward_text_ar : data.reward_text_fr) || A.reward();
  }

  function render(animate) {
    var d = data, total = d.stamps_required, n = Math.min(d.stamps, total);
    $('hello').textContent = A.t('card_hello', { name: d.first_name });
    A.stampsGrid($('stamps'), n, total);
    if (animate && lastStamps != null && n > lastStamps) {
      var s = $('stamps').children[n - 1];
      if (s) s.classList.add('pop');
      A.toast(A.t('card_updated'), 'ok');
      if (navigator.vibrate) navigator.vibrate(80);
    }
    lastStamps = n;
    $('progress').textContent = A.t('card_progress', { n: n, total: total });
    $('reward-line').textContent = d.reward_ready ? '' : A.t('card_left', { n: total - n, reward: reward() });
    $('reward-ready').hidden = !d.reward_ready;
    $('reward-ready').textContent = A.t('card_ready', { reward: reward() });
    $('qr-hint').textContent = A.t(d.reward_ready ? 'card_ready_hint' : 'card_show_qr');
    $('last-visit').textContent = d.last_visit ? A.t('card_last_visit', { date: A.fmtDate(d.last_visit) }) : A.t('card_no_visit');
    $('rewards-used').textContent = A.t('card_rewards_used', { n: d.rewards_redeemed });
  }

  function load(silent) {
    if (!silent) show('loading');
    return A.rpc('get_card', { p_token: token }).then(function (r) {
      if (!r || !r.ok) {
        A.store.del('card_token');
        show('not-found');
        stopPolling();
        return;
      }
      data = r;
      render(silent);
      show('card');
    }).catch(function () { if (!silent) show('net-error'); });
  }

  // refresh every 15 s while the card is on screen, so the new stamp appears by itself at the counter
  function startPolling() { stopPolling(); timer = setInterval(function () { if (!document.hidden) load(true); }, 15000); }
  function stopPolling() { if (timer) clearInterval(timer); timer = null; }
  document.addEventListener('visibilitychange', function () { if (!document.hidden && data) load(true); });

  A.drawQR($('qr'), A.cardUrl(token), Math.min(260, window.innerWidth - 96));
  load(false).then(startPolling);
  $('retry').addEventListener('click', function () { load(false); });
  document.addEventListener('langchange', function () { if (data) render(false); });

  // ---- install (PWA)
  var deferred = null;
  window.addEventListener('beforeinstallprompt', function (e) {
    e.preventDefault();
    deferred = e;
    $('install').hidden = false;
  });
  $('install').addEventListener('click', function () {
    if (!deferred) return;
    deferred.prompt();
    deferred.userChoice.then(function () { deferred = null; $('install').hidden = true; });
  });
  window.addEventListener('appinstalled', function () { $('install').hidden = true; });
  if (isIOS && !standalone) $('install-ios').hidden = false;

  // ---- keep / share the link
  var link = A.cardUrl(token);
  $('copy-link').addEventListener('click', function () {
    var done = function () { A.toast(A.t('card_copied'), 'ok'); };
    if (navigator.clipboard && navigator.clipboard.writeText) navigator.clipboard.writeText(link).then(done, function () { window.prompt('', link); });
    else window.prompt('', link);
  });
  if (navigator.share) {
    $('share-link').hidden = false;
    $('share-link').addEventListener('click', function () {
      navigator.share({ title: A.C.business.name, url: link }).catch(function () { /* cancelled */ });
    });
  }

  // ---- wallet (version 2)
  $('wallet').hidden = !(A.C.features && A.C.features.wallet);

  if ('serviceWorker' in navigator) navigator.serviceWorker.register('/sw.js').catch(function () { /* optional */ });
})();
