import { test, expect, openPdf, save, inspectPdf, fixture, sha256, touchDrag, center, annotBox, settled, swipe } from './helpers.mjs';

const near = (a, b, tol = 1.5) => ['x', 'y', 'w', 'h'].every((k) => Math.abs(a[k] - b[k]) < tol);
const pixelAt = (page, vx, vy) => page.evaluate(({ vx, vy }) => {
  const c = document.getElementById('page-canvas');
  const k = c.width / 595;
  return [...c.getContext('2d').getImageData(Math.round(vx * k), Math.round(vy * k), 1, 1).data].slice(0, 3);
}, { vx, vy });
const LOGO = { x: 100, y: 842 - 700, w: 200, h: 100 }; // visual pt, page 1

test('21a. editable images are outlined; selecting without changing keeps the page identical', async ({ app: { page } }) => {
  const original = await sha256(fixture('images.pdf'));
  await openPdf(page, 'images.pdf');
  await expect(page.locator('.pdf-image-hint')).toHaveCount(1); // the repeated stamp is not editable
  await page.locator('.pdf-image-hint').click();
  await expect(page.locator('.annot-image.selected')).toHaveCount(1);
  await expect(page.locator('#btn-annot-replace')).toBeVisible();
  expect(near(await annotBox(page, '.annot-image.selected', 595), LOGO)).toBe(true);
  await page.click('#btn-annot-done');
  await expect(page.locator('.annot-image')).toHaveCount(0);
  await expect(page.locator('.pdf-image-hint')).toHaveCount(1);
  // Read mode: no outline. Full-page scan (page 3): not editable.
  await page.click('#btn-mode');
  await expect(page.locator('.pdf-image-hint')).toHaveCount(0);
  await page.click('#btn-mode');
  await page.locator('#thumbs .thumb-btn').nth(2).click();
  await expect(page.locator('#page-indicator')).toHaveText('3 / 3');
  await settled(page);
  await expect(page.locator('.pdf-image-hint')).toHaveCount(0);
  const out = await save(page);
  const [p1] = await inspectPdf(out.bytes);
  expect(p1.images).toHaveLength(3);
  expect(p1.images.some((i) => near(i, LOGO))).toBe(true);
  expect(await sha256(fixture('images.pdf'))).toBe(original);
});

test('21b. move and resize an image of the PDF; the export paints it once, at the new place', async ({ app: { page } }) => {
  await openPdf(page, 'images.pdf');
  expect(await pixelAt(page, 200, 192)).toEqual([220, 30, 30]); // logo colour
  await page.locator('.pdf-image-hint').click();
  await expect(page.locator('.annot-image.selected')).toHaveCount(1);
  const c = await center(page.locator('.annot-image.selected'));
  await touchDrag(page, c, { x: c.x + 20, y: c.y + 120 });
  const h = await center(page.locator('.annot-image.selected .resize-handle'));
  await touchDrag(page, h, { x: h.x + 30, y: h.y + 10 });
  const box = await annotBox(page, '.annot-image.selected', 595);
  expect(box.y).toBeGreaterThan(LOGO.y + 50);
  expect(box.w).toBeGreaterThan(LOGO.w);
  // The page behind no longer shows the original at its old place.
  await expect.poll(() => pixelAt(page, 120, 150)).toEqual([255, 255, 255]);
  await page.click('#btn-annot-done');
  await expect(page.locator('.annot-image')).toHaveCount(1); // changed: stays an object
  const out = await save(page);
  const [p1] = await inspectPdf(out.bytes);
  expect(p1.images).toHaveLength(3);
  expect(p1.images.some((i) => near(i, box)), JSON.stringify({ box, images: p1.images })).toBe(true);
  expect(p1.images.some((i) => near(i, LOGO))).toBe(false);
});

test('21c. delete an image of the PDF', async ({ app: { page } }) => {
  await openPdf(page, 'images.pdf');
  await page.locator('.pdf-image-hint').click();
  await expect(page.locator('.annot-image.selected')).toHaveCount(1);
  await page.click('#btn-annot-delete');
  await expect(page.locator('.annot-image')).toHaveCount(0);
  await expect.poll(() => pixelAt(page, 200, 192)).toEqual([255, 255, 255]);
  await expect(page.locator('.pdf-image-hint')).toHaveCount(0);
  const out = await save(page);
  const [p1] = await inspectPdf(out.bytes);
  expect(p1.images).toHaveLength(2);
  expect(p1.text).toContain('IMAGES P1');
});

test('21d. replace an image of the PDF, keeping its width', async ({ app: { page } }) => {
  await openPdf(page, 'images.pdf');
  await page.locator('.pdf-image-hint').click();
  await expect(page.locator('.annot-image.selected')).toHaveCount(1);
  const [chooser] = await Promise.all([page.waitForEvent('filechooser'), page.click('#btn-annot-replace')]);
  await chooser.setFiles(fixture('signature.png')); // 300 × 100
  await expect.poll(() => page.locator('.annot-image.selected img').evaluate((i) => i.naturalWidth)).toBe(300);
  const box = await annotBox(page, '.annot-image.selected', 595);
  expect(Math.abs(box.w - LOGO.w)).toBeLessThan(1);
  expect(Math.abs(box.h - LOGO.w / 3)).toBeLessThan(1);
  await page.click('#btn-annot-done');
  const out = await save(page);
  const [p1] = await inspectPdf(out.bytes);
  expect(p1.images).toHaveLength(3);
  expect(p1.images.some((i) => near(i, box))).toBe(true);
  expect(p1.images.some((i) => near(i, LOGO))).toBe(false);
});

test('21e. rotated page: the moved image lands where it was dropped', async ({ app: { page } }) => {
  const before = (await inspectPdf(new Uint8Array(await (await import('node:fs/promises')).readFile(fixture('images.pdf')))))[1].images[0];
  await openPdf(page, 'images.pdf');
  await swipe(page, 'next');
  await expect(page.locator('#page-indicator')).toHaveText('2 / 3');
  await settled(page);
  await expect(page.locator('.pdf-image-hint')).toHaveCount(1);
  await page.locator('.pdf-image-hint').click();
  await expect(page.locator('.annot-image.selected')).toHaveCount(1);
  expect(near(await annotBox(page, '.annot-image.selected', 842), before), JSON.stringify(before)).toBe(true);
  const c = await center(page.locator('.annot-image.selected'));
  await touchDrag(page, c, { x: c.x + 60, y: c.y + 30 });
  const box = await annotBox(page, '.annot-image.selected', 842);
  await page.click('#btn-annot-done');
  const out = await save(page);
  const p2 = (await inspectPdf(out.bytes))[1];
  expect(p2.images).toHaveLength(1);
  expect(near(p2.images[0], box), JSON.stringify({ box, got: p2.images[0] })).toBe(true);
});
