/* Shared code for every page: config, theme, language (FR / AR right-to-left), API calls, small UI helpers. */
(function () {
  'use strict';
  var C = window.APP_CONFIG;
  var I = window.I18N;

  // ---------- safe storage (private mode / blocked storage must not break the page)
  var store = {
    get: function (k) { try { return window.localStorage.getItem(k); } catch (e) { return null; } },
    set: function (k, v) { try { window.localStorage.setItem(k, v); } catch (e) { /* ignore */ } },
    del: function (k) { try { window.localStorage.removeItem(k); } catch (e) { /* ignore */ } }
  };

  // ---------- language
  var langs = (C.languages && C.languages.length ? C.languages : ['fr']).filter(function (l) { return I[l]; });
  var lang = store.get('lang');
  if (langs.indexOf(lang) < 0) lang = langs.indexOf(C.defaultLanguage) >= 0 ? C.defaultLanguage : langs[0];

  function t(key, vars) {
    var s = (I[lang] && I[lang][key]) || I.fr[key] || key;
    // values are wrapped in Unicode isolates so a Latin name or a number never jumps around in an Arabic sentence
    if (vars) s = s.replace(/\{(\w+)\}/g, function (m, k) { return vars[k] == null ? m : (lang === 'ar' ? '\u2068' + vars[k] + '\u2069' : vars[k]); });
    return s;
  }
  function pick(obj) { // {fr: '...', ar: '...'} → current language
    if (!obj || typeof obj === 'string') return obj || '';
    return obj[lang] || obj.fr || '';
  }
  function applyLang() {
    var html = document.documentElement;
    html.lang = lang;
    html.dir = lang === 'ar' ? 'rtl' : 'ltr';
    document.querySelectorAll('[data-i18n]').forEach(function (el) { el.textContent = t(el.getAttribute('data-i18n')); });
    document.querySelectorAll('[data-i18n-ph]').forEach(function (el) { el.placeholder = t(el.getAttribute('data-i18n-ph')); });
    document.querySelectorAll('[data-i18n-aria]').forEach(function (el) { el.setAttribute('aria-label', t(el.getAttribute('data-i18n-aria'))); });
    document.querySelectorAll('[data-lang-toggle]').forEach(function (el) {
      el.hidden = langs.length < 2;
      el.textContent = t('switch_to');
    });
    var tt = document.querySelector('[data-title]');
    if (tt) document.title = t(tt.getAttribute('data-title')) + ' · ' + C.business.name;
  }
  function setLang(l) {
    if (langs.indexOf(l) < 0) return;
    lang = l;
    store.set('lang', l);
    applyLang();
    document.dispatchEvent(new CustomEvent('langchange'));
  }

  // ---------- theme + brand
  function applyTheme() {
    var r = document.documentElement.style, c = C.colors || {};
    var map = { primary: '--primary', onPrimary: '--on-primary', accent: '--accent', background: '--bg',
                surface: '--surface', text: '--text', muted: '--muted' };
    Object.keys(map).forEach(function (k) { if (c[k]) r.setProperty(map[k], c[k]); });
    var meta = document.querySelector('meta[name="theme-color"]');
    if (meta && c.primary) meta.setAttribute('content', c.primary);
  }
  function applyBrand() {
    document.querySelectorAll('[data-brand-name]').forEach(function (el) { el.textContent = C.business.name; });
    document.querySelectorAll('[data-brand-tagline]').forEach(function (el) { el.textContent = pick(C.business.tagline); });
    document.querySelectorAll('img[data-brand-logo]').forEach(function (el) { el.src = C.business.logo; el.alt = C.business.name; });
  }

  // ---------- formatting
  function locale() { return lang === 'ar' ? 'ar-MA-u-nu-latn' : 'fr-MA'; }
  function fmtDate(d) {
    if (!d) return '';
    return new Date(d).toLocaleDateString(locale(), { day: 'numeric', month: 'long', year: 'numeric' });
  }
  function fmtDateTime(d) {
    if (!d) return '';
    return new Date(d).toLocaleString(locale(), { day: '2-digit', month: '2-digit', year: 'numeric', hour: '2-digit', minute: '2-digit' });
  }
  function fmtTime(d) {
    return new Date(d).toLocaleTimeString(locale(), { hour: '2-digit', minute: '2-digit' });
  }

  // ---------- API: public functions (publishable key only, no login)
  function rpc(name, args) {
    if (window.DemoBackend) return window.DemoBackend.rpc(name, args); // demo mode (no Supabase)
    var url = C.supabase.url.replace(/\/+$/, '') + '/rest/v1/rpc/' + name;
    return fetch(url, {
      method: 'POST',
      headers: { 'apikey': C.supabase.publishableKey, 'Content-Type': 'application/json' },
      body: JSON.stringify(args || {}),
      cache: 'no-store',
      credentials: 'omit',
      referrerPolicy: 'no-referrer'
    }).then(function (res) {
      return res.json().catch(function () { return null; }).then(function (body) {
        if (!res.ok) { var e = new Error((body && body.message) || ('HTTP ' + res.status)); e.status = res.status; throw e; }
        return body;
      });
    });
  }

  // ---------- API: staff (Supabase Auth session; needs vendor/supabase loaded on the page)
  var client = null;
  function sb() {
    if (window.DemoBackend) return window.DemoBackend.client; // demo mode (no Supabase)
    if (!client) {
      client = window.supabase.createClient(C.supabase.url, C.supabase.publishableKey, {
        auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: false, storageKey: 'loyalty-staff-auth' }
      });
    }
    return client;
  }
  function staffRpc(name, args) {
    return sb().rpc(name, args || {}).then(function (r) {
      if (r.error) { var e = new Error(r.error.message); e.code = r.error.code; throw e; }
      return r.data;
    });
  }

  // ---------- QR code (vendor/qrcode) drawn on a canvas, crisp on every screen
  function drawQR(canvas, text, sizeCss) {
    var qr = window.qrcode(0, 'M');
    qr.addData(text);
    qr.make();
    var n = qr.getModuleCount(), quiet = 4, total = n + quiet * 2;
    var dpr = Math.max(window.devicePixelRatio || 1, 2);
    var size = sizeCss || 240;
    canvas.width = Math.round(size * dpr);
    canvas.height = Math.round(size * dpr);
    canvas.style.width = size + 'px';
    canvas.style.height = size + 'px';
    var ctx = canvas.getContext('2d'), cell = canvas.width / total;
    ctx.fillStyle = '#ffffff';
    ctx.fillRect(0, 0, canvas.width, canvas.height);
    ctx.fillStyle = '#000000';
    for (var r = 0; r < n; r++) for (var c = 0; c < n; c++) {
      if (qr.isDark(r, c)) ctx.fillRect(Math.floor((c + quiet) * cell), Math.floor((r + quiet) * cell), Math.ceil(cell), Math.ceil(cell));
    }
  }

  // ---------- small UI helpers
  var toastTimer;
  function toast(msg, kind) {
    var el = document.getElementById('toast');
    if (!el) { el = document.createElement('div'); el.id = 'toast'; el.setAttribute('role', 'status'); document.body.appendChild(el); }
    el.textContent = msg;
    el.className = 'toast show ' + (kind || '');
    clearTimeout(toastTimer);
    toastTimer = setTimeout(function () { el.className = 'toast'; }, 3500);
  }
  function el(tag, attrs, children) {
    var e = document.createElement(tag);
    if (attrs) Object.keys(attrs).forEach(function (k) {
      if (k === 'text') e.textContent = attrs[k];
      else if (k === 'class') e.className = attrs[k];
      else if (k.slice(0, 2) === 'on') e.addEventListener(k.slice(2), attrs[k]);
      else if (attrs[k] != null && attrs[k] !== false) e.setAttribute(k, attrs[k] === true ? '' : attrs[k]);
    });
    (children || []).forEach(function (c) { if (c != null) e.appendChild(typeof c === 'string' ? document.createTextNode(c) : c); });
    return e;
  }
  function tokenFrom(text) { // a card URL ".../card/#TOKEN" or the bare token
    if (!text) return null;
    var m = String(text).trim().match(/(?:#|^)(?:t=)?([A-Za-z0-9_-]{43})$/);
    return m ? m[1] : null;
  }
  function cardUrl(token) {
    var base = (C.siteUrl || window.location.origin).replace(/\/+$/, '');
    return base + '/card/#' + token;
  }
  function stampsGrid(container, n, total) {
    container.textContent = '';
    for (var i = 0; i < total; i++) {
      var filled = i < n;
      container.appendChild(el('span', { class: 'stamp' + (filled ? ' filled' : ''), 'aria-hidden': 'true',
        text: filled ? (C.loyalty.stampIcon || '★') : String(i + 1) }));
    }
    container.setAttribute('aria-label', t('card_progress', { n: n, total: total }));
  }

  // ---------- boot
  applyTheme();
  document.addEventListener('DOMContentLoaded', function () {
    applyBrand();
    applyLang();
    document.querySelectorAll('[data-lang-toggle]').forEach(function (b) {
      b.addEventListener('click', function () { setLang(langs[(langs.indexOf(lang) + 1) % langs.length]); });
    });
  });

  window.App = {
    C: C, t: t, pick: pick, store: store, lang: function () { return lang; }, setLang: setLang, applyLang: applyLang,
    fmtDate: fmtDate, fmtDateTime: fmtDateTime, fmtTime: fmtTime,
    rpc: rpc, sb: sb, staffRpc: staffRpc, drawQR: drawQR, toast: toast, el: el,
    tokenFrom: tokenFrom, cardUrl: cardUrl, stampsGrid: stampsGrid,
    reward: function () { return pick(C.loyalty.rewardText); }
  };
})();
