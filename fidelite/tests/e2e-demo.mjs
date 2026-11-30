// Browser test of DEMO MODE (config.js with an empty supabase.url): everything runs in one browser, like a prospect demo.
// Usage: serve the folder (e.g. DEMO=1 node tests/local/mock-supabase.mjs), then BASE_URL=http://localhost:8787 node tests/e2e-demo.mjs
import { createRequire } from 'node:module';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../scripts/load-config.mjs';

const { chromium } = createRequire(import.meta.url)('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:8787').replace(/\/+$/, '');
const OUT = process.env.OUT_DIR || path.join(root, 'tests', 'screenshots');
mkdirSync(OUT, { recursive: true });
const problems = [];
let step = 0;
const ok = (m) => console.log(`  PASS ${String(++step).padStart(2)}  ${m}`);
const assert = (c, m) => { if (!c) throw new Error('FAIL: ' + m); ok(m); };
const shot = (p, n) => p.screenshot({ path: path.join(OUT, n + '.png'), fullPage: true });
function watch(p, label) {
  p.on('console', (m) => { if (m.type() === 'error') problems.push(`${label}: ${m.text()}`); });
  p.on('pageerror', (e) => problems.push(`${label}: ${e.message}`));
}

// fake webcam that films the given card QR
async function fakeCamera(browser, url) {
  const p = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await p.setContent('<body style="margin:0"><canvas id="c" width="640" height="480"></canvas></body>');
  await p.addScriptTag({ path: path.join(root, 'vendor/qrcode/qrcode-1.4.4.js') });
  await p.evaluate((u) => {
    const qr = window.qrcode(0, 'M'); qr.addData(u); qr.make();
    const n = qr.getModuleCount(), cell = Math.floor(300 / n), size = cell * n, ctx = document.getElementById('c').getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 480); ctx.fillStyle = '#000';
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect((640 - size) / 2 + c * cell, (480 - size) / 2 + r * cell, cell, cell);
  }, url);
  const jpg = await p.screenshot({ type: 'jpeg', quality: 92 });
  await p.close();
  const f = path.join(OUT, 'fake-camera-demo.mjpeg');
  writeFileSync(f, Buffer.concat(Array(30).fill(jpg)));
  return f;
}

const tmp = await chromium.launch();
const cam = await fakeCamera(tmp, BASE + '/card/#DEMOcardAmina7sur10xxxxxxxxxxxxxxxxxxxxxxxx');
await tmp.close();
const browser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${cam}`] });
try {
  const ctx = await browser.newContext({ viewport: { width: 412, height: 900 }, permissions: ['camera'], acceptDownloads: true, isMobile: true, hasTouch: true });

  // customer
  const cust = await ctx.newPage(); watch(cust, 'customer');
  await cust.goto(BASE + '/join/');
  assert(await cust.locator('.demo-bar').isVisible(), 'demo banner shown');
  await cust.fill('#phone', '06 11 22 33 44');
  await cust.fill('#first_name', 'Prospect');
  await cust.check('#consent');
  await cust.click('#submit');
  await cust.waitForURL(/\/card\/#[A-Za-z0-9_-]{43}$/);
  await cust.waitForSelector('#card:not([hidden])');
  assert((await cust.textContent('#progress')).includes('0 / 10'), 'register → card 0 / 10 (no Supabase)');
  await shot(cust, 'demo-01-card');
  await cust.goto(BASE + '/join/');
  await cust.fill('#phone', '+212611223344'); await cust.fill('#first_name', 'Bis'); await cust.click('#submit');
  await cust.waitForSelector('#err:not([hidden])');
  assert(/déjà une carte/.test(await cust.textContent('#err')), 'same number → "déjà une carte"');

  // staff
  const staff = await ctx.newPage(); watch(staff, 'staff');
  await staff.goto(BASE + '/staff/login/');
  assert((await staff.textContent('#demo-logins')).includes('personnel@demo.ma'), 'login page shows the demo accounts');
  await shot(staff, 'demo-02-login');
  await staff.fill('#email', 'personnel@demo.ma'); await staff.fill('#password', 'demo1234'); await staff.click('#submit');
  await staff.waitForURL(BASE + '/staff/');
  await staff.click('#scan-btn');
  await staff.waitForSelector('#customer:not([hidden])', { timeout: 20000 });
  assert(await staff.textContent('#c-name') === 'Amina', 'camera scan of the demo card → Amina 7/10');
  await staff.click('#add-btn');
  await staff.waitForFunction(() => document.getElementById('c-progress').textContent.includes('8 / 10'));
  assert(await staff.locator('#add-btn').isDisabled(), '+1 → 8/10, then blocked (demo limit 1 min)');
  await shot(staff, 'demo-03-staff');

  // full card → redeem (Youssef is full)
  await staff.click('#next-btn');
  await staff.fill('#phone', '0600000002'); await staff.click('#search-form button[type=submit]');
  await staff.waitForSelector('#redeem-btn:not([hidden])');
  staff.once('dialog', (d) => d.accept());
  await staff.click('#redeem-btn');
  await staff.waitForFunction(() => document.getElementById('c-progress').textContent.includes('0 / 10'));
  ok('full card (Youssef) → redeem → 0 / 10');
  await staff.goto(BASE + '/staff/dashboard/');
  await staff.waitForURL(BASE + '/staff/');
  ok('staff cannot open the owner dashboard');

  // owner
  await staff.click('#logout');
  await staff.waitForURL(/\/staff\/login\//);
  await staff.fill('#email', 'proprietaire@demo.ma'); await staff.fill('#password', 'demo1234'); await staff.click('#submit');
  await staff.waitForURL(BASE + '/staff/');
  await staff.click('[data-tab=dashboard]');
  await staff.waitForSelector('#log tr');
  const log = await staff.textContent('#log');
  assert(log.includes('Amina') && log.includes('Yassine (démo)'), 'dashboard log shows the stamp by the staff member');
  const total = Number(await staff.textContent('#s-total'));
  assert(total === 41, 'dashboard: 40 demo customers + the new one');
  await shot(staff, 'demo-04-dashboard');
  const [dl] = await Promise.all([staff.waitForEvent('download'), staff.click('#export')]);
  assert(readFileSync(await dl.path(), 'utf8').includes('212611223344'), 'CSV export includes the new consenting customer');
  await staff.click('[data-tab=team]');
  await staff.waitForSelector('#list .card');
  await staff.fill('#n-name', 'Salma'); await staff.fill('#n-email', 'salma@demo.ma'); await staff.fill('#n-pass', 'motdepasse10');
  await staff.click('#add-btn');
  await staff.waitForFunction(() => document.getElementById('list').textContent.includes('salma@demo.ma'));
  ok('owner adds a staff account (demo)');

  // customer card updated + Arabic
  await cust.goto(BASE + '/card/#DEMOcardAmina7sur10xxxxxxxxxxxxxxxxxxxxxxxx');
  await cust.waitForSelector('#card:not([hidden])');
  assert((await cust.textContent('#progress')).includes('8 / 10'), "Amina's card shows the new stamp 8 / 10");
  await cust.click('[data-lang-toggle]');
  assert(await cust.evaluate(() => document.documentElement.dir) === 'rtl', 'Arabic → right to left');
  await shot(cust, 'demo-05-card-ar');

  if (problems.length) throw new Error('Browser errors / CSP violations:\n  ' + problems.join('\n  '));
  ok('no JavaScript error and no CSP violation');
  console.log(`\nDEMO MODE: ALL ${step} STEPS PASSED`);
} catch (e) {
  console.error('\n' + e.message);
  if (problems.length) console.error(problems.join('\n'));
  process.exitCode = 1;
} finally {
  await browser.close();
}
