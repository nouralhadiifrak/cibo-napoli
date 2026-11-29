// Makes the phone icons (192 / 512 px PNG) from the logo, using the Chromium that Playwright provides.
// Usage: node scripts/make-icons.mjs            (reads business.logo from config.js)
// No Playwright? Make two square PNGs (192 and 512 px) by hand and save them as assets/icons/icon-192.png / icon-512.png.
import { readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { loadConfig, root } from './load-config.mjs';

const C = loadConfig();
const { chromium } = createRequire(import.meta.url)('playwright');
const logoPath = root + C.business.logo;
const mime = logoPath.endsWith('.svg') ? 'image/svg+xml' : 'image/png';
const src = `data:${mime};base64,${readFileSync(logoPath).toString('base64')}`;
const browser = await chromium.launch();
for (const size of [192, 512]) {
  const page = await browser.newPage({ viewport: { width: size, height: size } });
  await page.setContent(`<html><body style="margin:0;background:${C.colors.primary}">
    <img src="${src}" style="width:${size}px;height:${size}px;object-fit:contain;display:block"></body></html>`);
  writeFileSync(`${root}/assets/icons/icon-${size}.png`, await page.screenshot({ omitBackground: false }));
  await page.close();
}
await browser.close();
console.log('Icons written: assets/icons/icon-192.png, icon-512.png');
