/* Owner: manage staff accounts. Create / new password / delete go through the "manage-staff" edge function;
   name, role and active flag go through the owner_set_staff database function. */
(function () {
  'use strict';
  var A = window.App, $ = function (id) { return document.getElementById(id); }, el = A.el;
  var staff = [];

  Staff.guard({ tab: 'team', ownerOnly: true }).then(load);

  function load() {
    A.staffRpc('owner_list_staff').then(function (l) { staff = l; render(); }).catch(fail);
  }

  function errText(code) {
    var k = 'err_' + code;
    return window.I18N.fr[k] ? A.t(k) : A.t('error_generic');
  }

  function fn(body) {
    return A.sb().functions.invoke('manage-staff', { body: body }).then(function (r) {
      if (r.error) {
        // non-2xx: read the JSON error code from the response if there is one
        var ctx = r.error.context;
        if (ctx && typeof ctx.json === 'function') return ctx.json().then(function (b) { throw new Error(b.error || 'generic'); });
        throw new Error('network');
      }
      return r.data;
    });
  }

  function setStaff(u, patch) {
    A.staffRpc('owner_set_staff', Object.assign({ p_user_id: u.user_id, p_display_name: null, p_role: null, p_active: null }, patch))
      .then(function (r) { if (r.ok) { A.toast(A.t('updated'), 'ok'); load(); } else A.toast(errText(r.error), 'err'); })
      .catch(fail);
  }

  function render() {
    var box = $('list'); box.textContent = '';
    staff.forEach(function (u) {
      var actions = [];
      if (!u.is_me) {
        actions.push(el('button', { class: 'btn ghost', type: 'button', text: A.t(u.active ? 'deactivate' : 'activate'),
          onclick: function () { setStaff(u, { p_active: !u.active }); } }));
        actions.push(el('button', { class: 'btn ghost', type: 'button', text: A.t(u.role === 'owner' ? 'make_staff' : 'make_owner'),
          onclick: function () { setStaff(u, { p_role: u.role === 'owner' ? 'staff' : 'owner' }); } }));
      }
      actions.push(el('button', { class: 'btn ghost', type: 'button', text: A.t('reset_password'), onclick: function () {
        var p = window.prompt(A.t('reset_password') + ' — ' + u.email + '\n' + A.t('password_min'));
        if (!p) return;
        fn({ action: 'reset_password', user_id: u.user_id, password: p })
          .then(function () { A.toast(A.t('updated'), 'ok'); })
          .catch(function (e) { A.toast(errText(e.message), 'err'); });
      } }));
      if (!u.is_me) actions.push(el('button', { class: 'btn danger', type: 'button', text: A.t('delete_account'), onclick: function () {
        if (!window.confirm(A.t('delete_account') + ' : ' + u.display_name + ' (' + u.email + ') ?')) return;
        fn({ action: 'delete', user_id: u.user_id })
          .then(function () { A.toast(A.t('updated'), 'ok'); load(); })
          .catch(function (e) { A.toast(errText(e.message), 'err'); });
      } }));

      box.appendChild(el('div', { class: 'card stack' }, [
        el('div', { class: 'row' }, [
          el('div', { class: 'grow' }, [
            el('b', { text: u.display_name + (u.is_me ? ' ' + A.t('you') : '') }),
            el('div', { class: 'small muted', text: u.email }),
            el('div', { class: 'small muted', text: A.t('last_login') + ' : ' + (u.last_sign_in_at ? A.fmtDateTime(u.last_sign_in_at) : A.t('never')) })
          ]),
          el('span', { class: 'badge' + (u.role === 'owner' ? ' accent' : ''), text: A.t(u.role === 'owner' ? 'role_owner' : 'role_staff') }),
          u.active ? null : el('span', { class: 'badge off', text: A.t('inactive') })
        ]),
        el('div', { class: 'row' }, actions)
      ]));
    });
  }

  $('add-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var err = $('add-err'); err.hidden = true;
    var body = { action: 'create', display_name: $('n-name').value.trim(), email: $('n-email').value.trim(),
                 password: $('n-pass').value, role: $('n-role').value };
    if (!body.display_name) { err.textContent = A.t('err_invalid_name'); err.hidden = false; return; }
    if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(body.email)) { err.textContent = A.t('err_invalid_email'); err.hidden = false; return; }
    if (body.password.length < 10) { err.textContent = A.t('err_weak_password'); err.hidden = false; return; }
    $('add-btn').disabled = true;
    fn(body).then(function () {
      A.toast(A.t('created'), 'ok');
      $('add-form').reset();
      load();
    }).catch(function (e) { err.textContent = errText(e.message); err.hidden = false; })
      .then(function () { $('add-btn').disabled = false; });
  });

  function fail(e) {
    if (e && e.code === '42501') { window.location.replace('/staff/'); return; }
    A.toast(A.t('error_network'), 'err');
  }
  document.addEventListener('langchange', render);
})();
