// Run after editing config.js:   node scripts/apply-config.mjs
// Writes: manifest.webmanifest, vercel.json (security headers with this client's Supabase URL),
//         supabase/02_settings.sql (the rules the DATABASE enforces: stamps, time limit, rate limits).
import { writeFileSync } from 'node:fs';
import { loadConfig, root } from './load-config.mjs';

const C = loadConfig();
const errors = [];
const url = String(C.supabase?.url || '');
if (!/^https:\/\/[a-z0-9-]+\.supabase\.co$/.test(url.replace(/\/+$/, ''))) errors.push('supabase.url must look like https://abcd.supabase.co');
const key = String(C.supabase?.publishableKey || '');
if (/service_role|sb_secret_/i.test(key)) { console.error('STOP: that is a SECRET key. Use the publishable key only.'); process.exit(1); }
if (key.startsWith('eyJ')) {
  try {
    const payload = JSON.parse(Buffer.from(key.split('.')[1], 'base64url').toString());
    if (payload.role !== 'anon') { console.error('STOP: this JWT key is not the anon key (role=' + payload.role + ').'); process.exit(1); }
  } catch { errors.push('publishableKey is not readable'); }
}
const n = Number(C.loyalty?.stampsRequired);
if (!Number.isInteger(n) || n < 1 || n > 50) errors.push('loyalty.stampsRequired must be 1..50');
const cd = Number(C.loyalty?.cooldownMinutes);
if (!Number.isInteger(cd) || cd < 0 || cd > 10080) errors.push('loyalty.cooldownMinutes must be 0..10080');
for (const l of C.languages || []) if (!['fr', 'ar'].includes(l)) errors.push('languages: only fr and ar');
const demo = !url && !key;  // both empty → DEMO MODE (js/demo.js), no database
const placeholder = demo || url.includes('YOUR-PROJECT-REF') || key.includes('REPLACE_ME');
const blocking = errors.filter((e) => !(placeholder && e.startsWith('supabase')));
if (blocking.length) { console.error('config.js problems:\n - ' + blocking.join('\n - ')); process.exit(1); }

// ---------- manifest
const lang = C.defaultLanguage || 'fr';
const manifest = {
  name: `${C.business.name} – Carte fidélité`,
  short_name: C.business.shortName || C.business.name.slice(0, 12),
  description: lang === 'ar' ? 'بطاقة الوفاء' : 'Carte fidélité',
  lang, dir: lang === 'ar' ? 'rtl' : 'ltr',
  start_url: '/', scope: '/', display: 'standalone', orientation: 'portrait',
  background_color: C.colors.background, theme_color: C.colors.primary,
  icons: [
    { src: C.business.icon192, sizes: '192x192', type: 'image/png', purpose: 'any' },
    { src: C.business.icon512, sizes: '512x512', type: 'image/png', purpose: 'any' },
    { src: C.business.icon512, sizes: '512x512', type: 'image/png', purpose: 'maskable' }
  ]
};
writeFileSync(`${root}/manifest.webmanifest`, JSON.stringify(manifest, null, 2) + '\n');

// ---------- vercel.json (security headers)
const supa = demo ? '' : placeholder ? 'https://*.supabase.co' : url.replace(/\/+$/, '');
const csp = (extra = {}) => [
  "default-src 'self'",
  "script-src 'self'",
  `style-src 'self'${extra.inlineStyle ? " 'unsafe-inline'" : ''}`,
  "img-src 'self' data: blob:",
  "font-src 'self'",
  `connect-src 'self'${supa ? ' ' + supa : ''}`,
  "media-src 'self' blob:",
  "worker-src 'self' blob:",
  "manifest-src 'self'",
  "object-src 'none'",
  "base-uri 'self'",
  "form-action 'self'",
  "frame-ancestors 'none'",
  'upgrade-insecure-requests'
].join('; ');
const common = [
  { key: 'X-Content-Type-Options', value: 'nosniff' },
  { key: 'X-Frame-Options', value: 'DENY' },
  { key: 'Referrer-Policy', value: 'no-referrer' },
  { key: 'Strict-Transport-Security', value: 'max-age=63072000; includeSubDomains; preload' },
  { key: 'Cross-Origin-Opener-Policy', value: 'same-origin' },
  { key: 'X-Robots-Tag', value: 'noindex, nofollow' }
];
const vercel = {
  $schema: 'https://openapi.vercel.sh/vercel.json',
  cleanUrls: false,
  trailingSlash: true,
  headers: [
    // Customer pages: camera OFF.
    { source: '/((?!staff/).*)', headers: [...common,
      { key: 'Content-Security-Policy', value: csp() },
      { key: 'Permissions-Policy', value: 'camera=(), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()' }] },
    // Staff pages: camera allowed (this site only). html5-qrcode needs inline styles.
    { source: '/staff/(.*)', headers: [...common,
      { key: 'Content-Security-Policy', value: csp({ inlineStyle: true }) },
      { key: 'Permissions-Policy', value: 'camera=(self), microphone=(), geolocation=(), payment=(), usb=(), interest-cohort=()' },
      { key: 'Cache-Control', value: 'no-store' }] },
    { source: '/(sw\\.js|config\\.js|manifest\\.webmanifest)', headers: [{ key: 'Cache-Control', value: 'public, max-age=0, must-revalidate' }] },
    { source: '/(.*)\\.webmanifest', headers: [{ key: 'Content-Type', value: 'application/manifest+json' }] },
    { source: '/vendor/(.*)', headers: [{ key: 'Cache-Control', value: 'public, max-age=31536000, immutable' }] }
  ],
  redirects: [
    { source: '/join', destination: '/join/', permanent: true },
    { source: '/card', destination: '/card/', permanent: true },
    { source: '/staff', destination: '/staff/', permanent: true }
  ]
};
writeFileSync(`${root}/vercel.json`, JSON.stringify(vercel, null, 2) + '\n');

// ---------- settings enforced by the database
const q = (s) => "'" + String(s ?? '').replace(/'/g, "''") + "'";
const rl = C.rateLimit || {};
const sql = `-- Generated by scripts/apply-config.mjs from config.js. Run it in the Supabase SQL editor after 01_schema.sql,
-- and again every time you change these values in config.js.
update public.settings set
  business_name    = ${q(C.business.name)},
  stamps_required  = ${n},
  cooldown_minutes = ${cd},
  reward_text_fr   = ${q(C.loyalty.rewardText.fr)},
  reward_text_ar   = ${q(C.loyalty.rewardText.ar || C.loyalty.rewardText.fr)},
  reg_per_ip_10min = ${Number(rl.perIp10Min ?? 3)},
  reg_per_ip_day   = ${Number(rl.perIpDay ?? 10)},
  reg_global_hour  = ${Number(rl.globalHour ?? 150)},
  retention_months = ${Number(C.privacy?.retentionMonths ?? 24)}
where id = 1;
select * from public.settings;
`;
writeFileSync(`${root}/supabase/02_settings.sql`, sql);

console.log('OK: manifest.webmanifest, vercel.json, supabase/02_settings.sql written for "' + C.business.name + '".');
if (demo) console.log('DEMO MODE: no Supabase. Data lives in each browser (js/demo.js). Fill supabase.url + publishableKey for a real client.');
else if (placeholder) console.log('NOTE: supabase.url / publishableKey are still placeholders. Fill them before deploying.');
