import { test, expect, openPdf, editMode, settled, center, touchDrag, thumbOrder, pageMetrics, waitRendered, swipe } from './helpers.mjs';

test('15a. a document opens in reading mode: no editing tool visible, Edit in the header', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf', { edit: false });
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');
  for (const id of ['#toolbar', '#btn-text', '#btn-date', '#btn-sign', '#btn-delete-page', '#btn-add', '#btn-save']) {
    await expect(page.locator(id), id).toBeHidden();
  }
  await expect(page.locator('#btn-mode')).toBeVisible();
  await expect(page.locator('#btn-mode')).toHaveAttribute('aria-pressed', 'false');
  // Navigation still works.
  await swipe(page, 'next');
  await expect(page.locator('#page-indicator')).toHaveText('2 / 4');
  // Long-press on a thumbnail does not reorder in reading mode.
  await expect.poll(() => page.locator('#thumbs canvas').count()).toBe(4);
  const before = await thumbOrder(page);
  const a = await center(page.locator('#thumbs .thumb').nth(0));
  const b = await center(page.locator('#thumbs .thumb').nth(2));
  await touchDrag(page, a, b, { hold: 600 });
  expect(await thumbOrder(page)).toEqual(before);
});

test('15b. switching modes keeps document, page, objects and zoom', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf', { edit: false });
  await swipe(page, 'next');
  await expect(page.locator('#page-indicator')).toHaveText('2 / 4');
  await expect(page.locator('#page-canvas')).toHaveAttribute('aria-label', /2/); // page 2 bitmap swapped in
  await waitRendered(page, () => true);
  const before = await pageMetrics(page);
  await page.click('#btn-zoom');
  await page.click('#btn-zoom-in');
  await page.click('#btn-zoom-in');
  await waitRendered(page, (m) => m.w > before.w * 1.5);
  const zoomRead = await page.locator('#zoom-value').textContent();

  await page.click('#btn-mode'); // one gesture
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'edit');
  await settled(page);
  await expect(page.locator('#page-indicator')).toHaveText('2 / 4');
  await expect(page.locator('#zoom-value')).toHaveText(zoomRead);
  await expect(page.locator('#toolbar')).toBeVisible();
  await expect(page.locator('#btn-save')).toBeVisible();
  await expect(page.locator('#btn-mode')).toHaveAttribute('aria-pressed', 'true');
  await page.click('#btn-date');
  await page.click('#btn-annot-done');

  await page.click('#btn-mode'); // back to reading, one gesture
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');
  await settled(page);
  await expect(page.locator('#zoom-value')).toHaveText(zoomRead);
  await expect(page.locator('.annot-date')).toBeVisible();
  await expect(page.locator('#toolbar')).toBeHidden();
  // Objects are not interactive while reading.
  expect(await page.locator('.annot-date').evaluate((n) => getComputedStyle(n).pointerEvents)).toBe('none');
  await expect(page.locator('#thumbs .thumb')).toHaveCount(4);
});
