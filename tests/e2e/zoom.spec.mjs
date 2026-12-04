import { test, expect, openPdf, save, inspectPdf, annotBox, center, pinch, doubleTap, pageMetrics, waitRendered, swipe } from './helpers.mjs';
import { MULTI } from '../fixtures/make-fixtures.mjs';



test('14a. zoom buttons, fit width / whole page, sharp re-render, objects stay aligned', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  const before = await pageMetrics(page);
  // Place an object, read its position in PDF points.
  await page.click('#btn-date');
  const posBefore = await annotBox(page, '.annot-date', MULTI[0].visual.w);

  await page.click('#btn-zoom');
  await page.click('#btn-zoom-in');
  await waitRendered(page, (m) => m.w > before.w * 1.2);
  await page.click('#btn-zoom-in');
  await waitRendered(page, (m) => m.w > before.w * 1.5);
  const zoomed = await pageMetrics(page);
  expect(zoomed.cw / zoomed.w, 'bitmap re-rendered at the new size').toBeGreaterThan(Math.min(zoomed.dpr, 3) * 0.95 * Math.min(1, Math.sqrt(4096 * 4096 / (zoomed.w * zoomed.h * zoomed.dpr ** 2))));
  const posZoomed = await annotBox(page, '.annot-date', MULTI[0].visual.w);
  for (const k of ['x', 'y', 'w', 'h']) expect(Math.abs(posZoomed[k] - posBefore[k]), k).toBeLessThan(0.6);

  await page.click('#btn-zoom-width');
  const stageW = await page.evaluate(() => document.getElementById('stage').clientWidth);
  await waitRendered(page, (m) => Math.abs(m.w - (stageW - 16)) < 2);
  await page.click('#btn-zoom');
  await page.click('#btn-zoom-page');
  const [sw, sh] = await page.evaluate(() => [document.getElementById('stage').clientWidth, document.getElementById('stage').clientHeight]);
  const fitPage = Math.min((sw - 16) / MULTI[0].visual.w, (sh - 16) / MULTI[0].visual.h) * MULTI[0].visual.w;
  await waitRendered(page, (m) => Math.abs(m.w - fitPage) < 1);
  await expect(page.locator('#zoom-value')).toHaveText(/\d+\s?%/);

  // Export is independent of the zoom level.
  await page.click('#btn-annot-done'); // Save is hidden while an object is selected
  const out = await save(page);
  const item = (await inspectPdf(out.bytes))[0].items.find((i) => /\d{2}\/\d{2}\/\d{4}/.test(i.str));
  expect(Math.abs(item.x - posBefore.x)).toBeLessThan(2);
});

test('14b. pinch to zoom keeps the pinched point in place and re-renders sharply', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  const before = await pageMetrics(page);
  const c = await center(page.locator('#page'));
  await pinch(page, c, 60, 180);
  await waitRendered(page, (m) => m.w > before.w * 2);
  const after = await pageMetrics(page);
  expect(after.cw / after.w).toBeGreaterThan(Math.min(after.dpr, 3) * 0.9 * Math.min(1, Math.sqrt(4096 * 4096 / (after.w * after.h * after.dpr ** 2))));
  // The page point that was under the fingers is still (roughly) under them.
  const rect = await page.locator('#page').boundingBox();
  expect(Math.abs((c.x - rect.x) / after.w - 0.5)).toBeLessThan(0.06);
  // Pinch back in.
  await pinch(page, c, 200, 50);
  await waitRendered(page, (m) => m.w < after.w * 0.6);
});

test('14c. double-tap zooms in, a second double-tap goes back to the whole page', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  const before = await pageMetrics(page);
  const c = await center(page.locator('#page'));
  await doubleTap(page, c);
  await waitRendered(page, (m) => m.w > before.w * 1.4);
  await page.waitForTimeout(400);
  await doubleTap(page, await center(page.locator('#stage')));
  await waitRendered(page, (m) => Math.abs(m.w - before.w) < 1);
});

test('14d. zoom level is kept when changing page', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-zoom');
  await page.click('#btn-zoom-width');
  const stageW = await page.evaluate(() => document.getElementById('stage').clientWidth);
  await waitRendered(page, (m) => Math.abs(m.w - (stageW - 16)) < 2);
  await swipe(page, 'next');
  await expect(page.locator('#page-indicator')).toHaveText('2 / 4');
  await waitRendered(page, (m) => Math.abs(m.w - (stageW - 16)) < 2);
});
