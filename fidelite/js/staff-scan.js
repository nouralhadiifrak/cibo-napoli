/* Staff counter screen: scan a card (BarcodeDetector, html5-qrcode fallback) or search by phone, then +1 / redeem.
   All changes go through database functions (add_stamp / redeem_reward) that check the role and the time limit. */
(function () {
  'use strict';
  var A = window.App, $ = function (id) { return document.getElementById(id); };
  var current = null, busy = false;

  Staff.guard({ tab: 'scan' }).then(function (me) {
    $('hello').textContent = me.display_name;
  });

  // ---------------------------------------------------------------- scanning
  var stream = null, rafId = null, h5 = null, scanning = false;

  function findErr(key) { $('find-err').textContent = A.t(key); $('find-err').hidden = !key; }

  function onCode(text) {
    var tok = A.tokenFrom(text);
    if (!tok) { findErr('invalid_qr'); return false; }
    stopScan();
    if (navigator.vibrate) navigator.vibrate(60);
    lookup(A.staffRpc('staff_find_by_token', { p_token: tok }));
    return true;
  }

  function startScan() {
    findErr(null);
    $('scan-area').hidden = false;
    $('scan-btn').hidden = true;
    scanning = true;
    var native = 'BarcodeDetector' in window
      ? window.BarcodeDetector.getSupportedFormats().then(function (f) { return f.indexOf('qr_code') >= 0; }).catch(function () { return false; })
      : Promise.resolve(false);
    native.then(function (ok) { return ok ? startNative() : startFallback(); }).catch(cameraError);
  }

  function startNative() {
    var detector = new window.BarcodeDetector({ formats: ['qr_code'] });
    var video = $('video');
    video.hidden = false; $('reader').hidden = true; $('scanner').classList.remove('h5');
    return navigator.mediaDevices.getUserMedia({ video: { facingMode: { ideal: 'environment' } }, audio: false }).then(function (s) {
      if (!scanning) { s.getTracks().forEach(function (t) { t.stop(); }); return; }
      stream = s;
      video.srcObject = s;
      return video.play().then(function () {
        var last = 0;
        var tick = function (ts) {
          if (!scanning) return;
          if (ts - last > 150 && video.readyState >= 2) {
            last = ts;
            detector.detect(video).then(function (codes) {
              if (scanning && codes.length) onCode(codes[0].rawValue);
            }).catch(function () { /* keep trying */ });
          }
          rafId = requestAnimationFrame(tick);
        };
        rafId = requestAnimationFrame(tick);
      });
    });
  }

  function loadScript(src) {
    return new Promise(function (resolve, reject) {
      if (window.Html5Qrcode) return resolve();
      var s = document.createElement('script');
      s.src = src; s.onload = resolve; s.onerror = reject;
      document.head.appendChild(s);
    });
  }

  function startFallback() {
    $('video').hidden = true; $('reader').hidden = false; $('scanner').classList.add('h5');
    return loadScript('/vendor/html5-qrcode/html5-qrcode-2.3.8.min.js').then(function () {
      if (!scanning) return;
      h5 = new window.Html5Qrcode('reader', { verbose: false });
      return h5.start({ facingMode: 'environment' }, { fps: 10, qrbox: function (w, h) { var m = Math.floor(Math.min(w, h) * 0.85); return { width: m, height: m }; } },
        function (text) { if (scanning) onCode(text); }, function () { /* no code in this frame */ });
    });
  }

  function cameraError(e) {
    stopScan();
    var name = e && (e.name || '');
    findErr(/NotAllowed|Permission|Security/i.test(name + (e && e.message)) ? 'camera_denied' : 'camera_none');
  }

  function stopScan() {
    scanning = false;
    if (rafId) cancelAnimationFrame(rafId);
    rafId = null;
    if (stream) stream.getTracks().forEach(function (t) { t.stop(); });
    stream = null;
    $('video').srcObject = null;
    if (h5) { var x = h5; h5 = null; x.stop().catch(function () {}).then(function () { try { x.clear(); } catch (e) { /* */ } }); }
    $('scan-area').hidden = true;
    $('scan-btn').hidden = false;
  }

  $('scan-btn').addEventListener('click', startScan);
  $('scan-stop').addEventListener('click', stopScan);
  document.addEventListener('visibilitychange', function () { if (document.hidden && scanning) stopScan(); });

  // ---------------------------------------------------------------- search by phone
  $('search-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    findErr(null);
    var p = $('phone').value.trim();
    if (!p) return;
    lookup(A.staffRpc('staff_find_by_phone', { p_phone: p }));
  });

  // ---------------------------------------------------------------- customer panel
  function lookup(promise) {
    promise.then(function (r) {
      if (!r.ok) { findErr(r.error === 'invalid_phone' ? 'err_invalid_phone' : 'not_found'); return; }
      showCustomer(r.customer, null);
    }).catch(handleError);
  }

  function handleError(e) {
    if (e && (e.code === '42501' || /not_staff/.test(e.message || ''))) { window.location.replace('/staff/login/?denied=1'); return; }
    A.toast(A.t('error_network'), 'err');
  }

  function showCustomer(c, msg) {
    current = c;
    $('find').hidden = true;
    $('customer').hidden = false;
    $('c-name').textContent = c.first_name;
    $('c-phone').textContent = c.phone_masked;
    $('c-since').textContent = A.t('customer_since', { date: A.fmtDate(c.created_at) });
    A.stampsGrid($('c-stamps'), Math.min(c.stamps, c.stamps_required), c.stamps_required);
    $('c-progress').textContent = A.t('card_progress', { n: c.stamps, total: c.stamps_required });
    $('c-visits').textContent = c.total_visits;
    $('c-rewards').textContent = c.rewards_redeemed;
    $('c-last').textContent = c.last_stamp_at ? A.fmtDateTime(c.last_stamp_at) : A.t('never');
    $('c-ready').hidden = !c.reward_ready;
    $('redeem-btn').hidden = !c.reward_ready;
    $('add-btn').hidden = c.reward_ready;
    var m = msg;
    if (!m && c.next_stamp_at && !c.reward_ready) m = A.t('err_cooldown', { time: A.fmtTime(c.next_stamp_at) });
    $('c-msg').textContent = m || '';
    $('c-msg').hidden = !m;
    $('add-btn').disabled = !!c.next_stamp_at;
    window.scrollTo({ top: 0, behavior: 'smooth' });
  }

  function act(fn) {
    if (!current || busy) return;
    busy = true;
    $('add-btn').disabled = $('redeem-btn').disabled = true;
    A.staffRpc(fn, { p_customer_id: current.id }).then(function (r) {
      if (r.ok) {
        if (fn === 'add_stamp') A.toast(A.t('stamp_added', { n: r.customer.stamps, total: r.customer.stamps_required }), 'ok');
        else A.toast(A.t('redeemed'), 'ok');
        if (navigator.vibrate) navigator.vibrate([40, 40, 40]);
        showCustomer(r.customer, null);
        return;
      }
      var msg = r.error === 'cooldown' ? A.t('err_cooldown', { time: A.fmtTime(r.next_stamp_at) })
              : r.error === 'card_full' ? A.t('err_card_full')
              : r.error === 'not_full' ? A.t('err_not_full') : A.t('not_found');
      if (r.customer) showCustomer(r.customer, msg); else A.toast(msg, 'err');
    }).catch(handleError).then(function () {
      busy = false;
      $('redeem-btn').disabled = false;
      if (current) $('add-btn').disabled = !!current.next_stamp_at;
    });
  }

  $('add-btn').addEventListener('click', function () { act('add_stamp'); });
  $('redeem-btn').addEventListener('click', function () {
    if (window.confirm(A.t('redeem_confirm', { reward: A.reward(), name: current.first_name }))) act('redeem_reward');
  });
  $('next-btn').addEventListener('click', function () {
    current = null;
    $('customer').hidden = true;
    $('find').hidden = false;
    $('phone').value = '';
    findErr(null);
  });
  document.addEventListener('langchange', function () { if (current) showCustomer(current, null); });
})();
