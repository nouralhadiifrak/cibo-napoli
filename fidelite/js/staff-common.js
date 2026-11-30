/* Shared by the staff pages: session check, staff role, navigation, logout. */
(function () {
  'use strict';
  var A = window.App;

  // Resolves with {display_name, role, ...} or redirects to the login page.
  function guard(opts) {
    opts = opts || {};
    return A.sb().auth.getSession().then(function (r) {
      var session = r.data && r.data.session;
      if (!session) { window.location.replace('/staff/login/'); return new Promise(function () {}); }
      return A.staffRpc('staff_me');
    }).then(function (me) {
      if (opts.ownerOnly && me.role !== 'owner') { window.location.replace('/staff/'); return new Promise(function () {}); }
      setupChrome(me, opts.tab);
      return me;
    }).catch(function (e) {
      if (e && (e.code === '42501' || /not_staff/.test(e.message))) {
        return A.sb().auth.signOut().then(function () { window.location.replace('/staff/login/?denied=1'); return new Promise(function () {}); });
      }
      throw e;
    });
  }

  function setupChrome(me, tab) {
    var tabs = document.getElementById('tabs');
    if (tabs) {
      tabs.hidden = false;
      tabs.querySelectorAll('a').forEach(function (a) {
        if (a.hasAttribute('data-owner')) a.hidden = me.role !== 'owner';
        a.classList.toggle('on', a.getAttribute('data-tab') === tab);
      });
    }
    var lo = document.getElementById('logout');
    if (lo) {
      lo.hidden = false;
      lo.onclick = function () { A.sb().auth.signOut().then(function () { window.location.replace('/staff/login/'); }); };
    }
  }

  // Signed out in another tab, or session expired → back to login
  document.addEventListener('DOMContentLoaded', function () {
    if (!/\/staff\/login\//.test(window.location.pathname)) {
      A.sb().auth.onAuthStateChange(function (event) {
        if (event === 'SIGNED_OUT') window.location.replace('/staff/login/');
      });
    }
  });

  window.Staff = { guard: guard };
})();
