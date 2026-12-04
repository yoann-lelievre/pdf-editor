import { test, expect, openPdf, typeText, settled, touchDrag, center } from './helpers.mjs';

const rect = (page, sel) => page.locator(sel).evaluate((n) => n.getBoundingClientRect().toJSON());
const overlaps = (a, b) => a.left < b.right && b.left < a.right && a.top < b.bottom && b.top < a.bottom;

test('18a. reading mode: one floating Edit button that retracts while scrolling down', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf', { edit: false });
  await expect(page.locator('.fab:visible')).toHaveCount(1);
  await expect(page.locator('#btn-edit')).toBeVisible();
  await page.tap('#btn-zoom');
  await page.tap('#btn-zoom-in');
  await page.tap('#btn-zoom-in');
  await page.tap('#btn-zoom'); // closes the menu
  await settled(page);
  await page.locator('#stage').evaluate((s) => { s.scrollTop = 0; });
  await page.waitForTimeout(50);
  await page.locator('#stage').evaluate((s) => { s.scrollTop = 200; });
  await expect(page.locator('#btn-edit')).toHaveClass(/retracted/);
  await page.locator('#stage').evaluate((s) => { s.scrollTop = 50; });
  await expect(page.locator('#btn-edit')).not.toHaveClass(/retracted/);
  await page.waitForTimeout(400); // slide-in transition
  // Safe area / viewport: the button is fully on screen and a 44px target.
  const r = await rect(page, '#btn-edit');
  const vp = page.viewportSize();
  expect(r.right).toBeLessThanOrEqual(vp.width);
  expect(r.bottom).toBeLessThanOrEqual(vp.height);
  expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44);
});

test('18b. editing: Save is the only floating button; a selection shows a contextual bar next to it, never over it', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await expect(page.locator('.fab:visible')).toHaveCount(1);
  await expect(page.locator('#btn-save')).toBeVisible();
  await page.tap('#btn-text');
  await typeText(page, 'Contexte');
  await expect(page.locator('#btn-save')).toBeHidden(); // never covers the object being edited
  await expect(page.locator('#ctxbar')).toBeVisible();
  await expect(page.locator('#btn-annot-edit')).toBeHidden(); // already typing
  const check = async () => {
    const bar = await rect(page, '#ctxbar');
    const obj = await rect(page, '.annot.selected');
    const stage = await rect(page, '#stage');
    expect(overlaps(bar, obj), 'bar does not cover the object').toBe(false);
    expect(Math.min(Math.abs(bar.bottom - obj.top), Math.abs(bar.top - obj.bottom)), 'bar next to the object').toBeLessThan(30);
    expect(bar.left).toBeGreaterThanOrEqual(stage.left);
    expect(bar.right).toBeLessThanOrEqual(stage.right);
    for (const b of await page.locator('#ctxbar button:visible').all()) {
      const r = await b.boundingBox();
      expect(Math.min(r.width, r.height)).toBeGreaterThanOrEqual(44);
    }
  };
  await check();
  await page.tap('#btn-format-done');
  await expect(page.locator('#ctxbar')).toBeHidden();
  await expect(page.locator('#btn-save')).toBeVisible();
  // Select again by a tap: Edit is offered; it starts typing with the focus in the text.
  await page.locator('.annot-text').tap();
  await expect(page.locator('#btn-annot-edit')).toBeVisible();
  await check();
  // Drag: the bar hides while moving and follows the object afterwards.
  const c = await center(page.locator('.annot-text'));
  await touchDrag(page, c, { x: c.x - 30, y: c.y - 120 });
  await expect(page.locator('#ctxbar')).toBeVisible();
  await check();
  // Zoom: still next to the object.
  await page.tap('#btn-zoom');
  await page.tap('#btn-zoom-in');
  await page.tap('#btn-zoom'); // closes the menu
  await settled(page);
  await page.locator('.annot-text').evaluate((n) => n.scrollIntoView({ block: 'center', inline: 'center' }));
  await page.waitForTimeout(100);
  await check();
  await page.tap('#btn-annot-edit');
  await expect(page.locator('.annot.editing .annot-label')).toBeFocused();
  await page.tap('#btn-annot-delete');
  await expect(page.locator('.annot')).toHaveCount(0);
  await expect(page.locator('#ctxbar')).toBeHidden();
});

test('18c. signature selected: contextual bar with delete and done only', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-sign');
  const pad = await page.locator('#sign-pad').boundingBox();
  await touchDrag(page, { x: pad.x + 30, y: pad.y + 40 }, { x: pad.x + 160, y: pad.y + 70 });
  await page.click('#btn-sign-apply');
  await expect(page.locator('.annot-image.selected')).toHaveCount(1);
  await expect(page.locator('#ctxbar')).toBeVisible();
  await expect(page.locator('#btn-annot-edit')).toBeHidden();
  await expect(page.locator('#formatbar')).toBeHidden();
  await expect(page.locator('#toolbar')).toBeVisible();
  await page.tap('#btn-annot-done');
  await expect(page.locator('#ctxbar')).toBeHidden();
});
