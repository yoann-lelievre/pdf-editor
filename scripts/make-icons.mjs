// Renders icons/icon.svg to the PNG sizes used by the manifests and iOS, with headless Chromium.
import { chromium } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { existsSync } from 'node:fs';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
const svg = await readFile(join(root, 'icons', 'icon.svg'), 'utf8');
const executablePath = process.env.CHROMIUM_PATH || (existsSync('/opt/pw-browsers/chromium') ? '/opt/pw-browsers/chromium' : undefined);
const browser = await chromium.launch({ executablePath });
const page = await browser.newPage();
const targets = [
  ['icon-192.png', 192, 0, true],
  ['icon-512.png', 512, 0, true],
  ['icon-maskable-512.png', 512, 0.1, false], // full-bleed background, content in the safe zone
  ['apple-touch-icon.png', 180, 0.06, false],
];
for (const [name, size, pad, rounded] of targets) {
  const inner = Math.round(size * (1 - pad * 2));
  const body = rounded
    ? svg
    : svg.replace('rx="96" fill="#1d4ed8"', 'fill="#1d4ed8"');
  await page.setViewportSize({ width: size, height: size });
  await page.setContent(`<html><body style="margin:0;background:${rounded ? 'transparent' : '#1d4ed8'};display:grid;place-items:center;width:${size}px;height:${size}px">
    <div style="width:${inner}px;height:${inner}px">${body.replace('<svg ', `<svg width="${inner}" height="${inner}" `)}</div></body></html>`);
  await page.screenshot({ path: join(root, 'icons', name), omitBackground: rounded });
  console.log('icons/' + name);
}
await browser.close();
