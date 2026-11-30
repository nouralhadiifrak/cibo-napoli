// End-to-end test in a real browser (Playwright / Chromium):
//   register → card → staff login → scan the card with the camera → +1 → cooldown → (card made full) → reward on
//   the card → redeem → owner dashboard + CSV → Arabic (RTL) → stand + A5 PDF. Fails on any CSP violation or JS error.
//
// Usage:
//   BASE_URL=http://localhost:8787 OWNER_EMAIL=o@x.ma OWNER_PASSWORD=... STAFF_EMAIL=s@x.ma STAFF_PASSWORD=... \
//   FILL_CMD='psql -d demo -c "update public.customers set stamps=9, last_stamp_at=now()-interval '\''4 hours'\'' where phone='\''{phone}'\''"' \
//   node tests/e2e.mjs
// FILL_CMD is a shell command that makes the test card 9/10 with an old last stamp (so the test does not wait 3 hours).
// Without FILL_CMD the test stops after the cooldown check.
import { createRequire } from 'node:module';
import { execSync } from 'node:child_process';
import { mkdirSync, writeFileSync, readFileSync } from 'node:fs';
import path from 'node:path';
import { root } from '../scripts/load-config.mjs';

const { chromium, devices } = createRequire(import.meta.url)('playwright');
const BASE = (process.env.BASE_URL || 'http://localhost:8787').replace(/\/+$/, '');
const OUT = process.env.OUT_DIR || path.join(root, 'tests', 'screenshots');
mkdirSync(OUT, { recursive: true });

const phoneLocal = '06' + String(Math.floor(10000000 + Math.random() * 89999999));
const phoneIntl = '+212' + phoneLocal.slice(1);
const problems = [];
let step = 0;
const ok = (msg) => console.log(`  PASS ${String(++step).padStart(2)}  ${msg}`);
function assert(cond, msg) { if (!cond) throw new Error('FAIL: ' + msg); ok(msg); }

function watch(page, label) {
  page.on('console', (m) => {
    if (m.type() === 'error' && !/Failed to load resource.*(400|401|403|404)/.test(m.text())) problems.push(`${label}: ${m.text()}`);
  });
  page.on('pageerror', (e) => problems.push(`${label}: ${e.message}`));
}
const shot = (page, name) => page.screenshot({ path: path.join(OUT, name + '.png'), fullPage: true });

// ---------- a fake camera that films the QR code (Chromium plays an MJPEG file as the webcam)
async function makeFakeCamera(browser, token) {
  const page = await browser.newPage({ viewport: { width: 640, height: 480 } });
  await page.setContent('<body style="margin:0;background:#fff"><canvas id="c" width="640" height="480"></canvas></body>');
  await page.addScriptTag({ path: path.join(root, 'vendor/qrcode/qrcode-1.4.4.js') });
  await page.evaluate((url) => {
    const qr = window.qrcode(0, 'M'); qr.addData(url); qr.make();
    const n = qr.getModuleCount(), cell = Math.floor(300 / n), size = cell * n;
    const ctx = document.getElementById('c').getContext('2d');
    ctx.fillStyle = '#fff'; ctx.fillRect(0, 0, 640, 480); ctx.fillStyle = '#000';
    const x0 = (640 - size) / 2, y0 = (480 - size) / 2;
    for (let r = 0; r < n; r++) for (let c = 0; c < n; c++) if (qr.isDark(r, c)) ctx.fillRect(x0 + c * cell, y0 + r * cell, cell, cell);
  }, BASE + '/card/#' + token);
  const jpg = await page.screenshot({ type: 'jpeg', quality: 92 });
  await page.close();
  const file = path.join(OUT, 'fake-camera.mjpeg');
  writeFileSync(file, Buffer.concat(Array(30).fill(jpg)));
  return file;
}

const browser = await chromium.launch();
let camBrowser = null;
try {
  console.log(`E2E on ${BASE}  (test phone ${phoneLocal})`);

  // ================= 1. customer registers on a phone
  const phoneCtx = await browser.newContext({ ...devices['Pixel 7'] });
  const cust = await phoneCtx.newPage();
  watch(cust, 'customer');
  await cust.goto(BASE + '/join/');
  assert(await cust.locator('#consent').isChecked() === false, 'consent checkbox is unchecked by default');
  await cust.fill('#phone', phoneLocal.replace(/(\d\d)(?=\d)/g, '$1 '));
  await cust.fill('#first_name', 'Testeur');
  await cust.check('#consent');
  await shot(cust, '01-join');
  await cust.click('#submit');
  await cust.waitForURL(/\/card\/#[A-Za-z0-9_-]{43}$/, { timeout: 15000 });
  const token = cust.url().split('#')[1];
  assert(token.length === 43 && !token.includes(phoneLocal.slice(2)), 'card URL holds a 43-char random token (not the phone)');
  await cust.waitForSelector('#card:not([hidden])');
  assert((await cust.textContent('#progress')).includes('0 / 10'), 'card shows 0 / 10');
  assert(await cust.evaluate(() => localStorage.getItem('card_token')) === token, 'token saved on the device (localStorage)');
  await shot(cust, '02-card-empty');

  // reopening "/" goes straight to the card
  await cust.goto(BASE + '/');
  await cust.waitForURL(/\/card\/#/);
  ok('reopening the site opens the saved card');

  // ================= 2. same number again → no duplicate
  const other = await browser.newContext({ ...devices['Pixel 7'] });
  const dup = await other.newPage();
  watch(dup, 'duplicate');
  await dup.goto(BASE + '/join/');
  await dup.fill('#phone', phoneIntl);
  await dup.fill('#first_name', 'Doublon');
  await dup.click('#submit');
  await dup.waitForSelector('#err:not([hidden])');
  assert(/déjà une carte/.test(await dup.textContent('#err')), 'same number (other format) → "ce numéro a déjà une carte"');
  await shot(dup, '03-join-duplicate');
  await other.close();

  // ================= 3. staff logs in and scans the card with the camera
  const cam = await makeFakeCamera(browser, token);
  camBrowser = await chromium.launch({ args: ['--use-fake-ui-for-media-stream', '--use-fake-device-for-media-stream', `--use-file-for-fake-video-capture=${cam}`] });
  const staffCtx = await camBrowser.newContext({ viewport: { width: 420, height: 900 }, permissions: ['camera'] });
  const staff = await staffCtx.newPage();
  watch(staff, 'staff');
  await staff.goto(BASE + '/staff/');
  await staff.waitForURL(/\/staff\/login\//);
  ok('staff page without login → login page');
  await staff.fill('#email', process.env.STAFF_EMAIL);
  await staff.fill('#password', 'wrong-password');
  await staff.click('#submit');
  await staff.waitForSelector('#err:not([hidden])');
  ok('wrong password refused');
  await staff.fill('#password', process.env.STAFF_PASSWORD);
  await staff.click('#submit');
  await staff.waitForURL(BASE + '/staff/');
  await staff.waitForSelector('#tabs:not([hidden])');
  assert(await staff.locator('[data-tab=dashboard]').isHidden(), 'staff (not owner) does not see the dashboard tab');
  await shot(staff, '04-staff-home');
  await staff.click('#scan-btn');
  await staff.waitForSelector('#customer:not([hidden])', { timeout: 20000 });
  assert(await staff.textContent('#c-name') === 'Testeur', 'camera scan found the customer (html5-qrcode fallback in headless Chromium)');
  assert((await staff.textContent('#c-phone')).includes('••••••'), 'phone is masked on the staff screen');

  // ================= 4. +1 visit, then cooldown
  await staff.click('#add-btn');
  await staff.waitForFunction(() => document.getElementById('c-progress').textContent.includes('1 / 10'));
  ok('+1 visit → 1 / 10');
  assert(await staff.locator('#add-btn').isDisabled(), '+1 is disabled right after (3 h limit)');
  assert(/Prochain tampon possible/.test(await staff.textContent('#c-msg')), 'cooldown message shows the next allowed time');
  await shot(staff, '05-staff-after-stamp');

  // card updates by itself (polling) → reload to be quick
  await cust.reload();
  await cust.waitForSelector('#card:not([hidden])');
  assert((await cust.textContent('#progress')).includes('1 / 10'), 'customer card shows 1 / 10');

  // search by phone (customer without the card)
  await staff.click('#next-btn');
  await staff.fill('#phone', phoneLocal);
  await staff.click('#search-form button[type=submit]');
  await staff.waitForSelector('#customer:not([hidden])');
  assert(await staff.textContent('#c-name') === 'Testeur', 'search by phone finds the customer');

  if (!process.env.FILL_CMD) {
    console.log('  (no FILL_CMD: stopping before the reward part)');
  } else {
    // ================= 5. card made 9/10 with an old last stamp (instead of waiting 9 × 3 h), then +1 → full
    execSync(process.env.FILL_CMD.replaceAll('{phone}', phoneIntl), { stdio: 'ignore' });
    await staff.click('#next-btn');
    await staff.fill('#phone', phoneLocal);
    await staff.click('#search-form button[type=submit]');
    await staff.waitForFunction(() => document.getElementById('c-progress').textContent.includes('9 / 10'));
    await staff.click('#add-btn');
    await staff.waitForSelector('#redeem-btn:not([hidden])');
    assert(await staff.locator('#add-btn').isHidden(), '10 / 10 → "+1" hidden, "Utiliser la récompense" shown');
    await shot(staff, '06-staff-reward-ready');

    await cust.reload();
    await cust.waitForSelector('#reward-ready:not([hidden])');
    ok('customer card shows "récompense prête"');
    await shot(cust, '07-card-reward-ready');

    // ================= 6. redeem
    staff.once('dialog', (d) => d.accept());
    await staff.click('#redeem-btn');
    await staff.waitForFunction(() => document.getElementById('c-progress').textContent.includes('0 / 10'));
    ok('redeem → card back to 0 / 10');
    await shot(staff, '08-staff-redeemed');
    await cust.reload();
    await cust.waitForSelector('#card:not([hidden])');
    assert((await cust.textContent('#rewards-used')).includes('1'), 'customer card: 1 reward obtained');
  }

  // staff cannot open the owner pages
  await staff.goto(BASE + '/staff/dashboard/');
  await staff.waitForURL(BASE + '/staff/');
  ok('staff is sent away from the owner dashboard');
  await staffCtx.close();
  await camBrowser.close();

  // ================= 7. owner dashboard, export, team
  const ownerCtx = await browser.newContext({ viewport: { width: 1280, height: 900 }, acceptDownloads: true });
  const owner = await ownerCtx.newPage();
  watch(owner, 'owner');
  await owner.goto(BASE + '/staff/login/');
  await owner.fill('#email', process.env.OWNER_EMAIL);
  await owner.fill('#password', process.env.OWNER_PASSWORD);
  await owner.click('#submit');
  await owner.waitForURL(BASE + '/staff/');
  await owner.click('[data-tab=dashboard]');
  await owner.waitForFunction(() => document.getElementById('s-total').textContent !== '–');
  await owner.waitForSelector('#log tr');
  const logText = await owner.textContent('#log');
  assert(logText.includes('Testeur') && logText.includes(process.env.STAFF_NAME || 'Yassine'), 'activity log shows the customer and the staff name');
  await shot(owner, '09-owner-dashboard');
  const [dl] = await Promise.all([owner.waitForEvent('download'), owner.click('#export')]);
  const csv = readFileSync(await dl.path(), 'utf8');
  assert(csv.includes(phoneIntl.slice(1)) && csv.startsWith('﻿prenom,telephone'), 'CSV export contains the consenting test customer');
  await owner.click('[data-tab=team]');
  await owner.waitForSelector('#list .card');
  ok('team page lists the staff accounts');
  await shot(owner, '10-owner-team');
  await ownerCtx.close();

  // ================= 8. Arabic (right to left)
  await cust.click('[data-lang-toggle]');
  assert(await cust.evaluate(() => document.documentElement.dir) === 'rtl', 'Arabic switches the page to right-to-left');
  await shot(cust, '11-card-arabic');
  await cust.goto(BASE + '/join/');
  assert(await cust.evaluate(() => document.documentElement.dir) === 'rtl', 'language choice is remembered');
  await shot(cust, '12-join-arabic');

  // ================= 9. stand
  const standCtx = await browser.newContext({ viewport: { width: 800, height: 1000 } });
  const stand = await standCtx.newPage();
  watch(stand, 'stand');
  await stand.goto(BASE + '/stand/');
  await shot(stand, '13-stand');
  await stand.pdf({ path: path.join(OUT, 'stand-A5.pdf'), format: 'A5', printBackground: true, margin: { top: 0, right: 0, bottom: 0, left: 0 } });
  ok('stand page renders; A5 PDF written');
  await standCtx.close();

  await phoneCtx.close();
  if (problems.length) throw new Error('Browser errors / CSP violations:\n  ' + problems.join('\n  '));
  ok('no JavaScript error and no CSP violation on any page');
  console.log(`\nALL E2E STEPS PASSED (${step}). Screenshots in ${OUT}`);
} catch (e) {
  console.error('\n' + e.message);
  if (problems.length) console.error('Browser errors:\n  ' + problems.join('\n  '));
  process.exitCode = 1;
} finally {
  if (camBrowser) await camBrowser.close().catch(() => {});
  await browser.close();
}
