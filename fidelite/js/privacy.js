/* Short privacy notice (Moroccan law 09-08). Filled from config.js; written in FR and AR. */
(function () {
  'use strict';
  var A = window.App, C = A.C;
  var T = {
    fr: function (v) { return [
      ['h1', 'Vos données personnelles'],
      ['p', 'Responsable du traitement : ' + v.controller + ', ' + v.address + '. Contact : ' + v.email + '.'],
      ['h2', 'Ce que nous collectons'],
      ['p', 'Votre numéro de téléphone, votre prénom, votre e-mail (facultatif), vos visites et récompenses, et votre choix de recevoir ou non nos offres.'],
      ['h2', 'Pourquoi'],
      ['p', 'Pour gérer votre carte fidélité (tampons et récompenses). Si vous avez coché la case, pour vous envoyer nos offres par WhatsApp ou SMS. Rien d’autre.'],
      ['h2', 'Qui y a accès'],
      ['p', 'Seulement ' + v.name + ' et son personnel. Vos données ne sont ni vendues ni partagées. Elles sont hébergées chez notre prestataire technique (Supabase) en Union européenne.'],
      ['h2', 'Combien de temps'],
      ['p', 'Tant que vous utilisez votre carte. Sans visite pendant ' + v.months + ' mois, votre carte est supprimée automatiquement.'],
      ['h2', 'Vos droits'],
      ['p', 'Conformément à la loi 09-08, vous pouvez accéder à vos données, les corriger, les supprimer, ou retirer votre accord pour les offres à tout moment : demandez au comptoir ou écrivez à ' + v.email + '.'],
      v.cndp ? ['p', 'Déclaration CNDP n° ' + v.cndp + '.'] : null
    ]; },
    ar: function (v) { return [
      ['h1', 'معطياتك الشخصية'],
      ['p', 'المسؤول عن المعالجة: ' + v.controller + '، ' + v.address + '. للتواصل: ' + v.email + '.'],
      ['h2', 'ما الذي نجمعه'],
      ['p', 'رقم هاتفك، اسمك الشخصي، بريدك الإلكتروني (اختياري)، زياراتك ومكافآتك، واختيارك تلقي عروضنا أم لا.'],
      ['h2', 'لماذا'],
      ['p', 'لتسيير بطاقة الوفاء الخاصة بك (الأختام والمكافآت). وإذا وافقت، لإرسال عروضنا عبر واتساب أو الرسائل القصيرة. لا شيء غير ذلك.'],
      ['h2', 'من يطّلع عليها'],
      ['p', 'فقط ' + v.name + ' وموظفوه. لا تُباع معطياتك ولا تُشارك. تُستضاف لدى مزودنا التقني (Supabase) في الاتحاد الأوروبي.'],
      ['h2', 'مدة الاحتفاظ'],
      ['p', 'ما دمت تستعمل بطاقتك. بدون زيارة لمدة ' + v.months + ' شهرًا، تُحذف بطاقتك تلقائيًا.'],
      ['h2', 'حقوقك'],
      ['p', 'طبقًا للقانون 09-08، يمكنك الاطلاع على معطياتك وتصحيحها وحذفها أو سحب موافقتك على العروض في أي وقت: اطلب ذلك عند الصندوق أو راسل ' + v.email + '.'],
      v.cndp ? ['p', 'تصريح اللجنة الوطنية لمراقبة حماية المعطيات ذات الطابع الشخصي رقم ' + v.cndp + '.'] : null
    ]; }
  };
  function render() {
    var v = { controller: C.privacy.controller || C.business.name, address: C.business.address, email: C.business.email,
              name: C.business.name, months: C.privacy.retentionMonths || 24, cndp: C.privacy.cndpNumber };
    var box = document.getElementById('text');
    box.textContent = '';
    (T[A.lang()] || T.fr)(v).forEach(function (b) { if (b) box.appendChild(A.el(b[0], { text: b[1] })); });
  }
  render();
  document.addEventListener('langchange', render);
})();
