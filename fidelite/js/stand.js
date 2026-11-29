/* Printable A5 counter stand: QR code → /join/. Print with the browser (A5, no margins) or "Save as PDF". */
(function () {
  'use strict';
  var A = window.App, C = A.C;
  var base = (C.siteUrl || window.location.origin).replace(/\/+$/, '');
  var url = base + '/join/';
  A.drawQR(document.getElementById('qr'), url, 300);
  var sub = document.getElementById('sub');
  sub.textContent = 'À ' + C.loyalty.stampsRequired + ' tampons : ' + C.loyalty.rewardText.fr;
  if (C.languages.indexOf('ar') >= 0 && C.loyalty.rewardText.ar) {
    sub.appendChild(document.createElement('br'));
    sub.appendChild(A.el('span', { dir: 'rtl', text: 'عند ' + C.loyalty.stampsRequired + ' أختام: ' + C.loyalty.rewardText.ar }));
  }
  document.getElementById('url').textContent = url.replace(/^https?:\/\//, '');
  document.getElementById('print').addEventListener('click', function () { window.print(); });
})();
