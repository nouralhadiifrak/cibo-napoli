/* DEMO MODE (no Supabase): when config.js has an empty supabase.url, this file plays the database in the browser.
   Same functions and same rules as supabase/01_schema.sql (unique phone, time limit, full card, owner-only pages),
   data saved on THIS device (localStorage). For showing the product to prospects; never for real customers.
   Demo logins: proprietaire@demo.ma / demo1234 (owner) · personnel@demo.ma / demo1234 (staff). */
(function () {
  'use strict';
  var C = window.APP_CONFIG;
  if (C.supabase && C.supabase.url) return; // real project configured → demo mode off

  var KEY = 'loyalty_demo_db_v1', SESSION = 'loyalty_demo_session';
  var COOLDOWN_MIN = 1; // demo: 1 minute between stamps (real default: config.loyalty.cooldownMinutes)
  var OWNER = { email: 'proprietaire@demo.ma', password: 'demo1234' };
  var STAFF = { email: 'personnel@demo.ma', password: 'demo1234' };

  function ls(k, v) {
    try {
      if (v === undefined) return window.localStorage.getItem(k);
      if (v === null) window.localStorage.removeItem(k); else window.localStorage.setItem(k, v);
    } catch (e) { return null; }
  }
  function now() { return Date.now(); }
  function iso(t) { return t == null ? null : new Date(t).toISOString(); }
  function uid() { return 'xxxxxxxx-xxxx-4xxx-yxxx-xxxxxxxxxxxx'.replace(/[xy]/g, function (c) { var r = Math.random() * 16 | 0; return (c === 'x' ? r : (r & 3 | 8)).toString(16); }); }
  function token() {
    var b = new Uint8Array(32); crypto.getRandomValues(b);
    var s = ''; for (var i = 0; i < b.length; i++) s += String.fromCharCode(b[i]);
    return btoa(s).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
  }
  var DAY = 864e5;

  // ---------------------------------------------------------------- demo data
  function seed() {
    var t = now(), db = {
      settings: { stamps_required: C.loyalty.stampsRequired, cooldown_minutes: COOLDOWN_MIN,
                  reward_text_fr: C.loyalty.rewardText.fr, reward_text_ar: C.loyalty.rewardText.ar || C.loyalty.rewardText.fr },
      staff: [
        { user_id: uid(), email: OWNER.email, password: OWNER.password, display_name: 'Nour (démo)', role: 'owner', active: true, created_at: t - 60 * DAY, last_sign_in_at: null },
        { user_id: uid(), email: STAFF.email, password: STAFF.password, display_name: 'Yassine (démo)', role: 'staff', active: true, created_at: t - 50 * DAY, last_sign_in_at: null }
      ],
      customers: [], log: []
    };
    var names = ['Fatima','Mohamed','Khadija','Omar','Salma','Hamza','Imane','Mehdi','Sara','Ayoub','Nadia','Karim','Houda','Anas',
      'Meryem','Rachid','Zineb','Adil','Hajar','Soufiane','Laila','Ghita','Ilyas','Kenza','Reda','Asmae','Bilal','Nora','Hicham',
      'Chaimae','Amine','Loubna','Othmane','Wiam','Tarik','Siham','Badr','Youssra'];
    var req = db.settings.stamps_required;
    function add(c) {
      db.customers.push(c);
      for (var g = 1; g <= c.total_visits; g++) {
        db.log.push({ id: db.log.length + 1, customer_id: c.id, staff_name: g % 2 ? 'Yassine (démo)' : 'Nour (démo)', action: 'stamp',
          stamps_after: 1 + (g - 1) % req, created_at: c.created_at + (t - c.created_at) * g / (c.total_visits + 1) });
        if (g % req === 0 && g / req <= c.rewards_redeemed) {
          db.log.push({ id: db.log.length + 1, customer_id: c.id, staff_name: 'Nour (démo)', action: 'redeem', stamps_after: 0,
            created_at: c.created_at + (t - c.created_at) * (g + 0.5) / (c.total_visits + 1) });
        }
      }
    }
    add({ id: uid(), phone: '+212600000001', first_name: 'Amina', email: 'amina@exemple.ma', consent_marketing: true, consent_at: t - 30 * DAY,
          card_token: 'DEMOcardAmina7sur10xxxxxxxxxxxxxxxxxxxxxxxx', stamps: Math.min(7, req - 1), total_visits: req + Math.min(7, req - 1),
          rewards_redeemed: 1, last_stamp_at: t - 2 * DAY, created_at: t - 30 * DAY });
    add({ id: uid(), phone: '+212600000002', first_name: 'Youssef', email: null, consent_marketing: true, consent_at: t - 34 * DAY,
          card_token: 'DEMOcardYoussefPleinxxxxxxxxxxxxxxxxxxxxxxx', stamps: req, total_visits: 2 * req, rewards_redeemed: 1,
          last_stamp_at: t - DAY, created_at: t - 34 * DAY });
    names.forEach(function (n, i) {
      var v = Math.floor(Math.random() * (2 * req + 4)), created = t - Math.random() * 35 * DAY;
      add({ id: uid(), phone: '+2127000000' + String(i + 1).padStart(2, '0'), first_name: n, email: null,
            consent_marketing: i % 3 !== 2, consent_at: i % 3 !== 2 ? created : null, card_token: token(),
            stamps: v % req, total_visits: v, rewards_redeemed: Math.floor(v / req),
            last_stamp_at: v ? t - Math.random() * 6 * DAY : null, created_at: created });
    });
    db.log.forEach(function (l, i) { l.id = i + 1; });
    return db;
  }
  function load() {
    var raw = ls(KEY), db = null;
    try { db = raw && JSON.parse(raw); } catch (e) { db = null; }
    if (!db || !db.customers) { db = seed(); save(db); }
    return db;
  }
  function save(db) { ls(KEY, JSON.stringify(db)); }

  // ---------------------------------------------------------------- same rules as the SQL functions
  function normalizePhone(p) {
    var d = String(p || '').replace(/[\s.\-()\/]/g, '');
    if (/^00212/.test(d)) d = '+212' + d.slice(5);
    else if (/^212\d{9}$/.test(d)) d = '+' + d;
    else if (/^0\d{9}$/.test(d)) d = '+212' + d.slice(1);
    else if (/^\+2120\d{9}$/.test(d)) d = '+212' + d.slice(5);
    return /^\+212[67]\d{8}$/.test(d) ? d : null;
  }
  function mask(p) { return '0' + p.charAt(4) + '••••••' + p.slice(-2); }
  function denied(msg) { var e = new Error(msg || 'not_staff'); e.code = '42501'; return e; }
  function session() { try { return JSON.parse(ls(SESSION) || 'null'); } catch (e) { return null; } }
  function me(db, ownerOnly) {
    var s = session();
    var st = s && db.staff.filter(function (x) { return x.user_id === s.user.id && x.active; })[0];
    if (!st) throw denied('not_staff');
    if (ownerOnly && st.role !== 'owner') throw denied('not_owner');
    return st;
  }
  function custJson(db, c) {
    var next = c.last_stamp_at ? c.last_stamp_at + db.settings.cooldown_minutes * 6e4 : null;
    if (next && next <= now()) next = null;
    return { id: c.id, first_name: c.first_name, phone_masked: mask(c.phone), stamps: c.stamps,
      stamps_required: db.settings.stamps_required, reward_ready: c.stamps >= db.settings.stamps_required,
      total_visits: c.total_visits, rewards_redeemed: c.rewards_redeemed, last_stamp_at: iso(c.last_stamp_at),
      next_stamp_at: iso(next), created_at: iso(c.created_at) };
  }
  function byId(db, id) { return db.customers.filter(function (c) { return c.id === id; })[0]; }
  function logIt(db, c, s, action) {
    db.log.push({ id: db.log.length + 1, customer_id: c.id, staff_name: s.display_name, action: action, stamps_after: c.stamps, created_at: now() });
  }

  var F = {
    register_customer: function (db, a) {
      if (a.p_website) return { ok: false, error: 'invalid_name' };
      var phone = normalizePhone(a.p_phone);
      if (!phone) return { ok: false, error: 'invalid_phone' };
      var name = String(a.p_first_name || '').trim().replace(/\s+/g, ' ');
      if (!name || name.length > 50 || /[<>{}\[\]\\\/@0-9]/.test(name)) return { ok: false, error: 'invalid_name' };
      var mail = String(a.p_email || '').trim().toLowerCase() || null;
      if (mail && !/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(mail)) return { ok: false, error: 'invalid_email' };
      if (db.customers.some(function (c) { return c.phone === phone; })) return { ok: false, error: 'phone_exists' };
      var c = { id: uid(), phone: phone, first_name: name, email: mail, consent_marketing: !!a.p_consent,
                consent_at: a.p_consent ? now() : null, card_token: token(), stamps: 0, total_visits: 0,
                rewards_redeemed: 0, last_stamp_at: null, created_at: now() };
      db.customers.push(c);
      return { ok: true, token: c.card_token };
    },
    get_card: function (db, a) {
      var c = db.customers.filter(function (x) { return x.card_token === a.p_token; })[0];
      if (!c || !/^[A-Za-z0-9_-]{43}$/.test(a.p_token || '')) return { ok: false, error: 'not_found' };
      return { ok: true, first_name: c.first_name, stamps: c.stamps, stamps_required: db.settings.stamps_required,
        reward_ready: c.stamps >= db.settings.stamps_required, rewards_redeemed: c.rewards_redeemed,
        reward_text_fr: db.settings.reward_text_fr, reward_text_ar: db.settings.reward_text_ar,
        last_visit: iso(c.last_stamp_at), member_since: iso(c.created_at) };
    },
    staff_me: function (db) {
      var s = me(db);
      return { display_name: s.display_name, role: s.role, stamps_required: db.settings.stamps_required, cooldown_minutes: db.settings.cooldown_minutes };
    },
    staff_find_by_token: function (db, a) {
      me(db);
      var c = db.customers.filter(function (x) { return x.card_token === a.p_token; })[0];
      return c ? { ok: true, customer: custJson(db, c) } : { ok: false, error: 'not_found' };
    },
    staff_find_by_phone: function (db, a) {
      me(db);
      var p = normalizePhone(a.p_phone);
      if (!p) return { ok: false, error: 'invalid_phone' };
      var c = db.customers.filter(function (x) { return x.phone === p; })[0];
      return c ? { ok: true, customer: custJson(db, c) } : { ok: false, error: 'not_found' };
    },
    add_stamp: function (db, a) {
      var s = me(db), c = byId(db, a.p_customer_id);
      if (!c) return { ok: false, error: 'not_found' };
      if (c.stamps >= db.settings.stamps_required) return { ok: false, error: 'card_full', customer: custJson(db, c) };
      var next = c.last_stamp_at ? c.last_stamp_at + db.settings.cooldown_minutes * 6e4 : 0;
      if (next > now()) return { ok: false, error: 'cooldown', next_stamp_at: iso(next), customer: custJson(db, c) };
      c.stamps++; c.total_visits++; c.last_stamp_at = now();
      logIt(db, c, s, 'stamp');
      return { ok: true, customer: custJson(db, c) };
    },
    redeem_reward: function (db, a) {
      var s = me(db), c = byId(db, a.p_customer_id);
      if (!c) return { ok: false, error: 'not_found' };
      if (c.stamps < db.settings.stamps_required) return { ok: false, error: 'not_full', customer: custJson(db, c) };
      c.stamps = 0; c.rewards_redeemed++;
      logIt(db, c, s, 'redeem');
      return { ok: true, customer: custJson(db, c) };
    },
    owner_stats: function (db) {
      me(db, true);
      var d = new Date(); d.setHours(0, 0, 0, 0); d.setDate(d.getDate() - ((d.getDay() + 6) % 7));
      var w = d.getTime();
      var cnt = function (arr, f) { return arr.filter(f).length; };
      return {
        total_customers: db.customers.length,
        new_this_week: cnt(db.customers, function (c) { return c.created_at >= w; }),
        visits_this_week: cnt(db.log, function (l) { return l.action === 'stamp' && l.created_at >= w; }),
        rewards_this_week: cnt(db.log, function (l) { return l.action === 'redeem' && l.created_at >= w; }),
        rewards_total: cnt(db.log, function (l) { return l.action === 'redeem'; }),
        consented: cnt(db.customers, function (c) { return c.consent_marketing; }),
        cards_full: cnt(db.customers, function (c) { return c.stamps >= db.settings.stamps_required; }),
        week_start: iso(w),
        top_customers: db.customers.filter(function (c) { return c.total_visits > 0; })
          .sort(function (a, b) { return b.total_visits - a.total_visits || a.created_at - b.created_at; }).slice(0, 10)
          .map(function (c) { return { first_name: c.first_name, phone_masked: mask(c.phone), total_visits: c.total_visits,
            rewards_redeemed: c.rewards_redeemed, stamps: c.stamps, last_stamp_at: iso(c.last_stamp_at), created_at: iso(c.created_at) }; })
      };
    },
    owner_activity: function (db, a) {
      me(db, true);
      var from = a.p_from ? Date.parse(a.p_from) : -Infinity, to = a.p_to ? Date.parse(a.p_to) : Infinity;
      var lim = Math.min(Math.max(a.p_limit || 50, 1), 500), off = Math.max(a.p_offset || 0, 0);
      return db.log.filter(function (l) { return l.created_at >= from && l.created_at < to && (!a.p_action || l.action === a.p_action); })
        .sort(function (x, y) { return y.created_at - x.created_at; }).slice(off, off + lim)
        .map(function (l) { var c = byId(db, l.customer_id) || { first_name: '?', phone: '+212600000000' };
          return { id: l.id, created_at: iso(l.created_at), action: l.action, staff_name: l.staff_name, stamps_after: l.stamps_after,
                   first_name: c.first_name, phone_masked: mask(c.phone) }; });
    },
    owner_export_consented: function (db) {
      me(db, true);
      return db.customers.filter(function (c) { return c.consent_marketing; })
        .sort(function (a, b) { return a.created_at - b.created_at; })
        .map(function (c) { return { first_name: c.first_name, phone: c.phone, consent_at: iso(c.consent_at) }; });
    },
    owner_delete_customer: function (db, a) {
      me(db, true);
      var p = normalizePhone(a.p_phone);
      if (!p) return { ok: false, error: 'invalid_phone' };
      var c = db.customers.filter(function (x) { return x.phone === p; })[0];
      if (!c) return { ok: false, error: 'not_found' };
      db.customers = db.customers.filter(function (x) { return x !== c; });
      db.log = db.log.filter(function (l) { return l.customer_id !== c.id; });
      return { ok: true };
    },
    owner_list_staff: function (db) {
      var m = me(db, true);
      return db.staff.map(function (s) { return { user_id: s.user_id, display_name: s.display_name, role: s.role, active: s.active,
        email: s.email, created_at: iso(s.created_at), last_sign_in_at: iso(s.last_sign_in_at), is_me: s.user_id === m.user_id }; });
    },
    owner_set_staff: function (db, a) {
      var m = me(db, true);
      if (a.p_user_id === m.user_id && ((a.p_role && a.p_role !== 'owner') || a.p_active === false)) return { ok: false, error: 'cannot_change_self' };
      var s = db.staff.filter(function (x) { return x.user_id === a.p_user_id; })[0];
      if (!s) return { ok: false, error: 'not_found' };
      if (a.p_display_name) s.display_name = String(a.p_display_name).trim();
      if (a.p_role) s.role = a.p_role;
      if (a.p_active != null) s.active = a.p_active;
      return { ok: true };
    }
  };

  function call(name, args) {
    return new Promise(function (resolve, reject) {
      setTimeout(function () { // feel like a network call
        try {
          var db = load();
          if (!F[name]) throw new Error('unknown function ' + name);
          var r = F[name](db, args || {});
          save(db);
          resolve(r);
        } catch (e) { reject(e); }
      }, 120);
    });
  }

  // ---------------------------------------------------------------- tiny stand-in for the supabase-js client
  var listeners = [];
  var client = {
    auth: {
      getSession: function () { return Promise.resolve({ data: { session: session() }, error: null }); },
      signInWithPassword: function (cred) {
        return new Promise(function (resolve) {
          setTimeout(function () {
            var db = load(), email = String(cred.email || '').toLowerCase();
            var s = db.staff.filter(function (x) { return x.email === email && x.password === cred.password; })[0];
            if (!s) return resolve({ data: {}, error: Object.assign(new Error('Invalid login credentials'), { status: 400 }) });
            s.last_sign_in_at = now(); save(db);
            var sess = { access_token: 'demo', user: { id: s.user_id, email: s.email } };
            ls(SESSION, JSON.stringify(sess));
            resolve({ data: { session: sess, user: sess.user }, error: null });
          }, 150);
        });
      },
      signOut: function () {
        ls(SESSION, null);
        listeners.forEach(function (f) { try { f('SIGNED_OUT', null); } catch (e) { /* */ } });
        return Promise.resolve({ error: null });
      },
      onAuthStateChange: function (f) { listeners.push(f); return { data: { subscription: { unsubscribe: function () {} } } }; }
    },
    rpc: function (name, args) {
      return call(name, args).then(function (data) { return { data: data, error: null }; },
        function (e) { return { data: null, error: { message: e.message, code: e.code } }; });
    },
    functions: {
      invoke: function (name, opts) {
        var b = (opts && opts.body) || {};
        return new Promise(function (resolve) {
          setTimeout(function () {
            var fail = function (code) { resolve({ data: null, error: { context: { json: function () { return Promise.resolve({ error: code }); } } } }); };
            var db = load(), m;
            try { m = me(db, true); } catch (e) { return fail('not_owner'); }
            if (b.action === 'create') {
              var email = String(b.email || '').trim().toLowerCase();
              if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) return fail('invalid_email');
              if (String(b.password || '').length < 10) return fail('weak_password');
              if (!String(b.display_name || '').trim()) return fail('invalid_name');
              if (db.staff.some(function (s) { return s.email === email; })) return fail('email_exists');
              db.staff.push({ user_id: uid(), email: email, password: b.password, display_name: String(b.display_name).trim(),
                role: b.role === 'owner' ? 'owner' : 'staff', active: true, created_at: now(), last_sign_in_at: null });
            } else if (b.action === 'reset_password') {
              var s1 = db.staff.filter(function (s) { return s.user_id === b.user_id; })[0];
              if (!s1) return fail('not_found');
              if (String(b.password || '').length < 10) return fail('weak_password');
              s1.password = b.password;
            } else if (b.action === 'delete') {
              if (b.user_id === m.user_id) return fail('cannot_change_self');
              db.staff = db.staff.filter(function (s) { return s.user_id !== b.user_id; });
            } else return fail('bad_request');
            save(db);
            resolve({ data: { ok: true }, error: null });
          }, 150);
        });
      }
    }
  };

  // ---------------------------------------------------------------- demo banner (+ reset)
  function banner() {
    if (document.body.classList.contains('stand-page')) return;
    var staffPage = /^\/staff\//.test(window.location.pathname);
    var bar = document.createElement('div');
    bar.className = 'demo-bar';
    var txt = document.createElement('span');
    txt.textContent = 'Mode démo : données enregistrées sur cet appareil uniquement.'
      + (staffPage ? ' Délai entre 2 tampons : ' + COOLDOWN_MIN + ' min.' : '');
    var reset = document.createElement('button');
    reset.type = 'button'; reset.textContent = 'Réinitialiser';
    reset.addEventListener('click', function () {
      if (!window.confirm('Remettre la démo à zéro ?')) return;
      ls(KEY, null); ls(SESSION, null); ls('card_token', null);
      window.location.href = staffPage ? '/staff/login/' : '/join/';
    });
    bar.appendChild(txt); bar.appendChild(reset);
    document.body.insertBefore(bar, document.body.firstChild);

    var hint = document.getElementById('demo-logins');
    if (hint) {
      hint.hidden = false;
      hint.textContent = 'Démo : ' + OWNER.email + ' / ' + OWNER.password + ' (propriétaire) · ' + STAFF.email + ' / ' + STAFF.password + ' (personnel)';
    }
  }
  document.addEventListener('DOMContentLoaded', banner);

  window.DemoBackend = { rpc: call, client: client };
})();
