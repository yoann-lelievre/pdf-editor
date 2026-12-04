import { test, expect, openPdf, settled } from './helpers.mjs';

const visibleButtons = (page) => page.evaluate(() => [...document.querySelectorAll('button, select')]
  .filter((b) => { const r = b.getBoundingClientRect(); const s = getComputedStyle(b);
    return r.width > 0 && r.height > 0 && s.visibility !== 'hidden' && !b.closest('[hidden]') && !b.closest('dialog:not([open])'); })
  .map((b) => b.id || b.className));

test('16a. thumbnails and toolbar collapse, reopen, and the state is remembered', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-thumbs');
  await expect(page.locator('#thumbs-wrap')).toBeHidden();
  await expect(page.locator('#btn-thumbs')).toHaveAttribute('aria-expanded', 'false');
  await page.click('#btn-tools-collapse');
  await expect(page.locator('#toolbar')).toBeHidden();
  await expect(page.locator('#btn-tools-expand')).toBeVisible();

  await page.reload();
  await page.waitForSelector('body.ready');
  await openPdf(page, 'multi.pdf');
  await expect(page.locator('#thumbs-wrap')).toBeHidden();
  await expect(page.locator('#toolbar')).toBeHidden();
  await page.click('#btn-tools-expand');
  await expect(page.locator('#toolbar')).toBeVisible();
  await page.click('#btn-thumbs');
  await expect(page.locator('#thumbs-wrap')).toBeVisible();
  await page.reload();
  await page.waitForSelector('body.ready');
  await openPdf(page, 'multi.pdf');
  await expect(page.locator('#thumbs-wrap')).toBeVisible();
  await expect(page.locator('#toolbar')).toBeVisible();
});

async function checkFullscreen(page) {
  await page.click('#btn-fullscreen');
  await expect(page.locator('body')).toHaveClass(/ui-hidden/);
  for (const sel of ['.topbar', '.pager', '#thumbs-wrap', '#toolbar', '#btn-save']) await expect(page.locator(sel), sel).toBeHidden();
  await expect(page.locator('#btn-exit-fullscreen')).toBeVisible();
  expect(await visibleButtons(page)).toEqual(['btn-exit-fullscreen']);
  await settled(page);
  // The page uses the freed space.
  const stage = await page.locator('#stage').boundingBox();
  const vp = page.viewportSize();
  expect(stage.height).toBeGreaterThan(vp.height * 0.9);
  await page.click('#btn-exit-fullscreen');
  await expect(page.locator('body')).not.toHaveClass(/ui-hidden/);
  await expect(page.locator('.topbar')).toBeVisible();
  await expect(page.locator('#toolbar')).toBeVisible();
}

test('16b. full screen with the Fullscreen API', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await checkFullscreen(page);
});

test.describe('without Fullscreen API (iPhone)', () => {
  test.beforeEach(async ({ page }) => {
    await page.addInitScript(() => {
      delete Element.prototype.requestFullscreen;
      delete Element.prototype.webkitRequestFullscreen;
      Object.defineProperty(Element.prototype, 'requestFullscreen', { value: undefined });
    });
  });
  test('16c. full screen falls back to a hidden interface', async ({ app: { page } }) => {
    await openPdf(page, 'multi.pdf');
    await checkFullscreen(page);
  });
});
