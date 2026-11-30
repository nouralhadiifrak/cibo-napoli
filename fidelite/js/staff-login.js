(function () {
  'use strict';
  var A = window.App, $ = function (id) { return document.getElementById(id); };
  function err(key) { $('err').textContent = A.t(key); $('err').hidden = false; }
  if (/denied=1/.test(window.location.search)) err('not_staff');

  A.sb().auth.getSession().then(function (r) { if (r.data && r.data.session) window.location.replace('/staff/'); });

  $('login-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    $('err').hidden = true;
    var btn = $('submit');
    btn.disabled = true;
    A.sb().auth.signInWithPassword({ email: $('email').value.trim(), password: $('password').value })
      .then(function (r) {
        if (r.error) throw r.error;
        return A.staffRpc('staff_me');
      })
      .then(function () { window.location.replace('/staff/'); })
      .catch(function (e) {
        if (e && (e.code === '42501' || /not_staff/.test(e.message || ''))) {
          A.sb().auth.signOut();
          err('not_staff');
        } else if (e && e.status === 400 || /invalid/i.test((e && e.message) || '')) err('login_error');
        else err('error_network');
      })
      .then(function () { btn.disabled = false; });
  });
})();
