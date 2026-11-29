/* Owner dashboard: stats, top 10, activity log, CSV export of consenting customers, right to erasure. */
(function () {
  'use strict';
  var A = window.App, $ = function (id) { return document.getElementById(id); }, el = A.el;
  var PAGE = 50, offset = 0, rows = [], stats = null;

  Staff.guard({ tab: 'dashboard', ownerOnly: true }).then(function () {
    loadStats();
    loadLog(true);
  });

  function loadStats() {
    A.staffRpc('owner_stats').then(function (s) { stats = s; renderStats(); }).catch(fail);
  }
  function renderStats() {
    var s = stats; if (!s) return;
    $('s-total').textContent = s.total_customers;
    $('s-new').textContent = s.new_this_week;
    $('s-visits').textContent = s.visits_this_week;
    $('s-rweek').textContent = s.rewards_this_week;
    $('s-rtotal').textContent = s.rewards_total;
    $('s-consent').textContent = s.consented;
    var tb = $('top'); tb.textContent = '';
    if (!s.top_customers.length) tb.appendChild(el('tr', null, [el('td', { colspan: 5, class: 'muted', text: A.t('no_data') })]));
    s.top_customers.forEach(function (c, i) {
      tb.appendChild(el('tr', null, [
        el('td', { text: String(i + 1) }), el('td', { text: c.first_name }),
        el('td', null, [el('span', { class: 'ltr', text: c.phone_masked })]),
        el('td', { class: 'num', text: String(c.total_visits) }), el('td', { class: 'num', text: String(c.rewards_redeemed) })
      ]));
    });
  }

  function dayStart(v) { return v ? new Date(v + 'T00:00:00').toISOString() : null; }
  function dayEnd(v) { if (!v) return null; var d = new Date(v + 'T00:00:00'); d.setDate(d.getDate() + 1); return d.toISOString(); }

  function loadLog(reset) {
    if (reset) { offset = 0; rows = []; }
    A.staffRpc('owner_activity', {
      p_from: dayStart($('f-from').value), p_to: dayEnd($('f-to').value),
      p_action: $('f-action').value || null, p_limit: PAGE, p_offset: offset
    }).then(function (list) {
      rows = rows.concat(list);
      offset += list.length;
      $('more').hidden = list.length < PAGE;
      renderLog();
    }).catch(fail);
  }
  function renderLog() {
    var tb = $('log'); tb.textContent = '';
    $('log-empty').hidden = rows.length > 0;
    rows.forEach(function (r) {
      tb.appendChild(el('tr', null, [
        el('td', { text: A.fmtDateTime(r.created_at) }),
        el('td', null, [el('span', { class: 'badge' + (r.action === 'redeem' ? ' accent' : ''), text: A.t(r.action === 'redeem' ? 'act_redeem' : 'act_stamp') })]),
        el('td', null, [r.first_name + ' ', el('span', { class: 'ltr muted small', text: r.phone_masked })]),
        el('td', { text: r.staff_name }),
        el('td', { class: 'num', text: String(r.stamps_after) })
      ]));
    });
  }
  ['f-action', 'f-from', 'f-to'].forEach(function (id) { $(id).addEventListener('change', function () { loadLog(true); }); });
  $('more').addEventListener('click', function () { loadLog(false); });

  // CSV for WhatsApp campaigns. Cells starting with = + - @ are escaped (spreadsheet formula injection).
  function cell(v) {
    var s = String(v == null ? '' : v);
    if (/^[=+\-@\t\r]/.test(s)) s = "'" + s;
    return '"' + s.replace(/"/g, '""') + '"';
  }
  $('export').addEventListener('click', function () {
    A.staffRpc('owner_export_consented').then(function (list) {
      var lines = [['prenom', 'telephone', 'consentement_le'].join(',')];
      list.forEach(function (r) { lines.push([cell(r.first_name), cell(r.phone.replace(/^\+/, '')), cell(r.consent_at)].join(',')); });
      var blob = new Blob(['﻿' + lines.join('\r\n')], { type: 'text/csv;charset=utf-8' });
      var a = el('a', { href: URL.createObjectURL(blob), download: 'clients-offres-' + new Date().toISOString().slice(0, 10) + '.csv' });
      document.body.appendChild(a); a.click(); a.remove();
      setTimeout(function () { URL.revokeObjectURL(a.href); }, 2000);
    }).catch(fail);
  });

  $('del-form').addEventListener('submit', function (ev) {
    ev.preventDefault();
    var p = $('del-phone').value.trim();
    if (!p || !window.confirm(A.t('delete_confirm', { phone: p }))) return;
    A.staffRpc('owner_delete_customer', { p_phone: p }).then(function (r) {
      if (r.ok) { A.toast(A.t('deleted'), 'ok'); $('del-phone').value = ''; loadStats(); loadLog(true); }
      else A.toast(A.t(r.error === 'invalid_phone' ? 'err_invalid_phone' : 'not_found'), 'err');
    }).catch(fail);
  });

  function fail(e) {
    if (e && e.code === '42501') { window.location.replace('/staff/'); return; }
    A.toast(A.t('error_network'), 'err');
  }
  document.addEventListener('langchange', function () { renderStats(); renderLog(); });
})();
