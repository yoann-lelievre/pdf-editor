// Touch navigation: one-finger swipes turn pages; there are no previous / next buttons.
import { test, expect, openPdf, swipe, settled, freeStagePoint, touchDrag } from './helpers.mjs';

const indicator = (page) => page.locator('#page-indicator');

test('22a. swipe left / right turns the page, in reading and editing mode', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf', { edit: false });
  await expect(page.locator('#btn-prev, #btn-next')).toHaveCount(0);
  await expect(page.locator('#page-scroll')).toBeHidden(); // touch: no document scrollbar
  await swipe(page, 'next');
  await expect(indicator(page)).toHaveText('2 / 4');
  await swipe(page, 'next');
  await expect(indicator(page)).toHaveText('3 / 4');
  await swipe(page, 'prev');
  await expect(indicator(page)).toHaveText('2 / 4');
  await page.click('#btn-mode');
  await settled(page);
  await swipe(page, 'next');
  await expect(indicator(page)).toHaveText('3 / 4');
  // Ends of the document: nothing happens.
  await swipe(page, 'next');
  await expect(indicator(page)).toHaveText('4 / 4');
  await swipe(page, 'next');
  await page.waitForTimeout(300);
  await expect(indicator(page)).toHaveText('4 / 4');
});

test('22b. short, vertical or object gestures do not turn the page', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await swipe(page, 'next', { distance: 30 }); // too short
  const p = await freeStagePoint(page);
  await touchDrag(page, p, { x: p.x - 80, y: p.y + 200 }, { steps: 6 }); // mostly vertical
  await page.waitForTimeout(300);
  await expect(indicator(page)).toHaveText('1 / 4');
  // Dragging a text box moves it, the page stays.
  await page.click('#btn-text');
  await page.click('#btn-format-done');
  const box = await page.locator('.annot-text').boundingBox();
  await page.locator('.annot-text').tap();
  const c = { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  await touchDrag(page, c, { x: c.x - 120, y: c.y }, { steps: 6 });
  await page.waitForTimeout(300);
  await expect(indicator(page)).toHaveText('1 / 4');
  await expect(page.locator('.annot-text')).toHaveCount(1);
});

test('22c. zoomed in: a swipe pans the page first, then turns it at the edge', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf', { edit: false });
  await page.tap('#btn-zoom');
  await page.tap('#btn-zoom-in');
  await page.tap('#btn-zoom-in');
  await page.tap('#btn-zoom'); // closes the menu
  await settled(page);
  const stage = page.locator('#stage');
  await expect.poll(() => stage.evaluate((s) => s.scrollWidth > s.clientWidth + 20)).toBe(true);
  await stage.evaluate((s) => { s.scrollLeft = 0; });
  await page.waitForTimeout(100);
  await swipe(page, 'next', { distance: 120 });
  await page.waitForTimeout(300);
  await expect(indicator(page)).toHaveText('1 / 4'); // panned instead
  expect(await stage.evaluate((s) => s.scrollLeft)).toBeGreaterThan(10);
  await stage.evaluate((s) => { s.scrollLeft = s.scrollWidth; });
  await page.waitForTimeout(100);
  await swipe(page, 'next', { distance: 120 });
  await expect(indicator(page)).toHaveText('2 / 4');
});
