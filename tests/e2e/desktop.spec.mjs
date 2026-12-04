// Mouse / trackpad: a whole-document scrollbar and wheel scrolling across pages.
import { test, expect, openPdf, settled } from './helpers.mjs';

const indicator = (page) => page.locator('#page-indicator');
const thumbBox = (page) => page.locator('#page-scroll-thumb').boundingBox();

test('23a. document scrollbar: visible, sized per page, drag / click / keyboard move between pages', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf', { edit: false });
  const bar = page.locator('#page-scroll');
  await expect(bar).toBeVisible();
  await expect(bar).toHaveAttribute('role', 'scrollbar');
  await expect(bar).toHaveAttribute('aria-valuenow', '1');
  await expect(bar).toHaveAttribute('aria-valuemax', '4');
  const track = await bar.boundingBox();
  let t = await thumbBox(page);
  expect(Math.abs(t.height - track.height / 4)).toBeLessThan(3); // one page of four
  expect(t.y - track.y).toBeLessThan(2);
  // Drag the thumb to the bottom: last page.
  await page.mouse.move(t.x + t.width / 2, t.y + 5);
  await page.mouse.down();
  await page.mouse.move(t.x + t.width / 2, track.y + track.height - 2, { steps: 8 });
  await page.mouse.up();
  await expect(indicator(page)).toHaveText('4 / 4');
  await expect(bar).toHaveAttribute('aria-valuenow', '4');
  t = await thumbBox(page);
  expect(track.y + track.height - (t.y + t.height)).toBeLessThan(2);
  // Click in the track: jumps there.
  await page.mouse.click(track.x + track.width / 2, track.y + track.height * 0.3);
  await expect(indicator(page)).toHaveText('2 / 4');
  // Keyboard on the focused scrollbar.
  await bar.focus();
  await page.keyboard.press('ArrowDown');
  await expect(indicator(page)).toHaveText('3 / 4');
  await page.keyboard.press('Home');
  await expect(indicator(page)).toHaveText('1 / 4');
  await page.keyboard.press('End');
  await expect(indicator(page)).toHaveText('4 / 4');
});

test('23b. wheel: scrolls inside the page, then continues on the next / previous page', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf', { edit: false });
  await page.click('#btn-zoom');
  await page.click('#btn-zoom-width');
  await page.click('#btn-zoom'); // closes the menu
  await settled(page);
  const stage = page.locator('#stage');
  const box = await stage.boundingBox();
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  const scrollable = await stage.evaluate((s) => s.scrollHeight > s.clientHeight + 20);
  if (scrollable) {
    await page.mouse.wheel(0, 120);
    await expect.poll(() => stage.evaluate((s) => s.scrollTop)).toBeGreaterThan(50);
    await expect(indicator(page)).toHaveText('1 / 4'); // still inside page 1
    await stage.evaluate((s) => { s.scrollTop = s.scrollHeight; });
    await page.waitForTimeout(100);
  }
  const thumbTop = (await page.locator('#page-scroll-thumb').boundingBox()).y;
  await page.mouse.wheel(0, 150);
  await expect(indicator(page)).toHaveText('2 / 4');
  await expect.poll(() => stage.evaluate((s) => s.scrollTop)).toBeLessThan(2); // top of the next page
  await expect.poll(async () => (await page.locator('#page-scroll-thumb').boundingBox()).y).toBeGreaterThan(thumbTop);
  await page.waitForTimeout(500); // past the inertia lock
  await page.mouse.wheel(0, -150);
  await expect(indicator(page)).toHaveText('1 / 4');
  if (scrollable) await expect.poll(() => stage.evaluate((s) => s.scrollTop + s.clientHeight >= s.scrollHeight - 2)).toBe(true); // bottom of the previous page
  // Ctrl + wheel still zooms, without turning the page.
  await page.waitForTimeout(500);
  await page.keyboard.down('Control');
  await page.mouse.wheel(0, 200);
  await page.keyboard.up('Control');
  await page.waitForTimeout(400);
  await expect(indicator(page)).toHaveText('1 / 4');
});

test('23c. one-page document: no document scrollbar; touch-only elements absent', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-delete-page');
  await page.click('#confirm-ok');
  await page.click('#btn-delete-page');
  await page.click('#confirm-ok');
  await page.click('#btn-delete-page');
  await page.click('#confirm-ok');
  await expect(indicator(page)).toHaveText('1 / 1');
  await expect(page.locator('#page-scroll')).toBeHidden();
  await expect(page.locator('#btn-prev, #btn-next, .fab')).toHaveCount(0);
});
