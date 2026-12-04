import {
  test, expect, openPdf, addPdfs, thumbOrder, touchDrag, center, save, inspectPdf, annotBox, fixture, sha256, todayIn, typeText } from './helpers.mjs';
import { MULTI } from '../fixtures/make-fixtures.mjs';

const ACCENTS = 'Été à Köln: Größe ç è ä ö ü ß';

test('1. open a PDF with the file picker; non-PDF is rejected with a translated error', async ({ app: { page } }) => {
  await page.setInputFiles('#file-open', fixture('not-a-pdf.pdf'));
  await expect(page.locator('#toast')).toContainText('is not a PDF file');
  await expect(page.locator('#empty')).toBeVisible();
  await openPdf(page, 'multi.pdf');
  await expect(page.locator('#page-indicator')).toHaveText('1 / 4');
  await expect(page.locator('#thumbs .thumb')).toHaveCount(4);
});

test('1b. desktop drag & drop of a file opens it', async ({ app: { page } }) => {
  const data = (await import('node:fs')).readFileSync(fixture('multi.pdf')).toString('base64');
  await page.evaluate(async (b64) => {
    const bytes = Uint8Array.from(atob(b64), (c) => c.charCodeAt(0));
    const dt = new DataTransfer();
    dt.items.add(new File([bytes], 'dropped.pdf', { type: 'application/pdf' }));
    for (const type of ['dragenter', 'dragover', 'drop']) {
      window.dispatchEvent(new DragEvent(type, { dataTransfer: dt, bubbles: true, cancelable: true }));
    }
  }, data);
  await expect(page.locator('#page-indicator')).toHaveText('1 / 4');
});

test('2. merge: append other PDFs after the open document', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await addPdfs(page, ['merge.pdf', 'merge.pdf']);
  await expect(page.locator('#thumbs .thumb')).toHaveCount(8);
  const out = await save(page);
  const pages = await inspectPdf(out.bytes);
  expect(pages.map((p) => p.text.match(/[PM]\d/)?.[0])).toEqual(['P1', 'P2', 'P3', 'P4', 'M1', 'M2', 'M1', 'M2']);
  // Rotations and crop boxes survive the copy.
  expect(pages.slice(0, 4).map((p) => [Math.round(p.w), Math.round(p.h)])).toEqual(MULTI.map((m) => [m.visual.w, m.visual.h]));
});

test('3. thumbnails for all pages, big view of the selected page, lazy rendering', async ({ app: { page } }) => {
  await openPdf(page, 'big.pdf');
  await expect(page.locator('#thumbs .thumb')).toHaveCount(80);
  await expect.poll(() => page.locator('#thumbs canvas').count()).toBeGreaterThan(0);
  const rendered = await page.locator('#thumbs canvas').count();
  expect(rendered, 'only visible thumbnails are rendered').toBeLessThan(40);
  await page.locator('#thumbs .thumb-btn').nth(5).click();
  await expect(page.locator('#page-indicator')).toHaveText('6 / 80');
  // Scroll to the end: the first thumbnails are released, the last ones rendered.
  await page.locator('#thumbs .thumb').last().scrollIntoViewIfNeeded();
  await expect.poll(() => page.locator('#thumbs .thumb').last().locator('canvas').count()).toBe(1);
  await expect.poll(() => page.locator('#thumbs .thumb').first().locator('canvas').count()).toBe(0);
  await page.locator('#btn-next').click();
  await expect(page.locator('#page-indicator')).toHaveText('7 / 80');
});

test('4a. reorder pages by touch drag (long-press) on the thumbnails', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await expect.poll(() => page.locator('#thumbs canvas').count()).toBe(4);
  const thumbs = page.locator('#thumbs .thumb');
  const from = await center(thumbs.nth(0));
  const last = await thumbs.nth(2).boundingBox();
  const vertical = await page.evaluate(() => getComputedStyle(document.getElementById('thumbs')).flexDirection === 'column');
  const to = vertical ? { x: from.x, y: last.y + last.height * 0.8 } : { x: last.x + last.width * 0.8, y: from.y };
  await touchDrag(page, from, to, { hold: 600 });
  // P1 now sits after P3.
  const out = await save(page);
  const pages = await inspectPdf(out.bytes);
  expect(pages.map((p) => p.text.match(/P\d/)[0])).toEqual(['P2', 'P3', 'P1', 'P4']);
});

test('4b. a quick swipe on the thumbnails scrolls instead of moving pages', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  const before = await thumbOrder(page);
  const thumbs = page.locator('#thumbs .thumb');
  const a = await center(thumbs.nth(0));
  const b = await center(thumbs.nth(2));
  await touchDrag(page, a, b, { hold: 0, steps: 5 });
  expect(await thumbOrder(page)).toEqual(before);
  await expect(page.locator('#thumbs .thumb').first()).not.toHaveClass(/dragging/);
});

test('4c. reorder pages with the mouse', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await expect.poll(() => page.locator('#thumbs canvas').count()).toBe(4); // layout settled
  const thumbs = page.locator('#thumbs .thumb');
  const from = await center(thumbs.nth(3));
  const first = await thumbs.nth(0).boundingBox();
  const vertical = await page.evaluate(() => getComputedStyle(document.getElementById('thumbs')).flexDirection === 'column');
  await page.mouse.move(from.x, from.y);
  await page.mouse.down();
  const to = vertical ? { x: from.x, y: first.y + 5 } : { x: first.x + 5, y: from.y };
  await page.mouse.move(to.x, to.y, { steps: 12 });
  await page.mouse.up();
  const out = await save(page);
  const pages = await inspectPdf(out.bytes);
  expect(pages.map((p) => p.text.match(/P\d/)[0])).toEqual(['P4', 'P1', 'P2', 'P3']);
});

test('4d. move buttons reorder the current page', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-move-right');
  await expect(page.locator('#page-indicator')).toHaveText('2 / 4');
  const out = await save(page);
  expect((await inspectPdf(out.bytes)).map((p) => p.text.match(/P\d/)[0])).toEqual(['P2', 'P1', 'P3', 'P4']);
});

test('5. delete pages (with translated confirmation)', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.locator('#thumbs .thumb-btn').nth(1).click();
  await page.click('#btn-delete-page');
  await expect(page.locator('#dlg-confirm')).toBeVisible();
  await expect(page.locator('#confirm-message')).toContainText('Page 2');
  await page.click('#confirm-cancel');
  await expect(page.locator('#thumbs .thumb')).toHaveCount(4);
  await page.click('#btn-delete-page');
  await page.click('#confirm-ok');
  await expect(page.locator('#thumbs .thumb')).toHaveCount(3);
  const out = await save(page);
  expect((await inspectPdf(out.bytes)).map((p) => p.text.match(/P\d/)[0])).toEqual(['P1', 'P3', 'P4']);
});

test('6. free text with accents on every rotation/crop box, font size, drag; exact placement in the export', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  const expected = [];
  for (let i = 0; i < 4; i++) {
    await page.locator('#thumbs .thumb-btn').nth(i).click();
    await expect(page.locator('#page-indicator')).toHaveText(`${i + 1} / 4`);
    await page.click('#btn-text');
    await typeText(page, `${ACCENTS} ${i + 1}`);
    await page.click('#btn-size-up');
    await page.click('#btn-size-up'); // 18 pt
    await expect(page.locator('#size-value')).toHaveText('18 pt');
    await page.click('#btn-annot-done'); // stop typing; dragging the text selects it again
    const ann = page.locator('.annot-text').last();
    const c = await center(ann);
    await touchDrag(page, c, { x: c.x - 40, y: c.y - 60 });
    const box = await annotBox(page, '.annot.selected', MULTI[i].visual.w);
    expected.push({ ...box, size: 18 });
    await page.click('#btn-annot-done');
  }
  const out = await save(page);
  const pages = await inspectPdf(out.bytes);
  for (let i = 0; i < 4; i++) {
    const item = pages[i].items.find((it) => it.str.includes('Größe'));
    expect(item, `text on page ${i + 1}`).toBeTruthy();
    expect(item.str).toBe(`${ACCENTS} ${i + 1}`);
    // Upright in the displayed orientation.
    expect(item.a).toBeGreaterThan(0);
    expect(Math.abs(item.b)).toBeLessThan(0.01);
    const e = expected[i];
    expect(Math.abs(item.x - e.x), `x on page ${i + 1}`).toBeLessThan(2);
    // Baseline lies inside the text box, near its lower part.
    expect(item.y, `baseline on page ${i + 1}`).toBeGreaterThan(e.y + e.size * 0.6);
    expect(item.y).toBeLessThan(e.y + e.h);
  }
});

test('6b. characters Helvetica cannot encode are flagged and block the export', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-text');
  await typeText(page, 'Łódź');
  await expect(page.locator('.annot.editing .annot-label')).toHaveAttribute('aria-invalid', 'true');
  await page.click('#btn-annot-done');
  await page.click('#btn-save');
  await expect(page.locator('#toast')).toContainText('Unsupported characters on page 1');
});

for (const lang of ['fr', 'de', 'en']) {
  test(`7. today's date in one tap (${lang})`, async ({ app: { page } }) => {
    await page.selectOption('#lang-select', lang);
    await openPdf(page, 'multi.pdf');
    await page.click('#btn-date');
    await expect(page.locator('.annot-date')).toHaveText(todayIn(lang));
    const c = await center(page.locator('.annot-date'));
    await touchDrag(page, c, { x: c.x + 30, y: c.y + 50 });
    await page.click('#btn-annot-done');
    const out = await save(page);
    expect((await inspectPdf(out.bytes))[0].text).toContain(todayIn(lang));
  });
}

test('8. signature: draw with the finger, place, resize; import a PNG', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-sign');
  await page.click('#sign-remember'); // do not store in this test
  const pad = await page.locator('#sign-pad').boundingBox();
  await touchDrag(page, { x: pad.x + 30, y: pad.y + 120 }, { x: pad.x + pad.width - 30, y: pad.y + 60 });
  await page.click('#btn-sign-apply');
  const sig = page.locator('.annot-image');
  await expect(sig).toHaveCount(1);
  const before = await annotBox(page, '.annot-image', MULTI[0].visual.w);
  const handle = await center(page.locator('.annot-image .resize-handle'));
  await touchDrag(page, handle, { x: handle.x + 40, y: handle.y + 40 });
  const after = await annotBox(page, '.annot-image', MULTI[0].visual.w);
  expect(after.w).toBeGreaterThan(before.w + 10);
  expect(after.w / after.h).toBeCloseTo(before.w / before.h, 1);
  const c = await center(sig);
  await touchDrag(page, c, { x: c.x - 30, y: c.y + 40 });
  const placed = await annotBox(page, '.annot-image', MULTI[0].visual.w);
  await page.click('#btn-annot-done');

  // Imported PNG on the rotated page 2.
  await page.locator('#thumbs .thumb-btn').nth(1).click();
  await page.click('#btn-sign');
  await page.click('#tab-import');
  await page.setInputFiles('#file-sign', fixture('signature.png'));
  await expect(page.locator('#sign-import-preview img')).toHaveCount(1);
  await page.click('#btn-sign-apply');
  const placed2 = await annotBox(page, '.annot-image', MULTI[1].visual.w);
  await page.click('#btn-annot-done');

  const out = await save(page);
  const pages = await inspectPdf(out.bytes);
  for (const [i, exp] of [[0, placed], [1, placed2]]) {
    expect(pages[i].images, `image on page ${i + 1}`).toHaveLength(1);
    const img = pages[i].images[0];
    for (const k of ['x', 'y', 'w', 'h']) expect(Math.abs(img[k] - exp[k]), `${k} page ${i + 1}`).toBeLessThan(2);
  }
});

test('9. signature remembered in IndexedDB across reloads, and can be removed', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-sign');
  await expect(page.locator('#saved-sign')).toBeHidden();
  await expect(page.locator('#sign-remember')).toBeChecked();
  const pad = await page.locator('#sign-pad').boundingBox();
  await touchDrag(page, { x: pad.x + 20, y: pad.y + 100 }, { x: pad.x + 200, y: pad.y + 40 });
  await page.click('#btn-sign-apply');
  await expect(page.locator('.annot-image')).toHaveCount(1); // placed once stored
  await page.reload();
  await page.waitForSelector('body.ready');
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-sign');
  await expect(page.locator('#saved-sign')).toBeVisible();
  await page.click('#btn-sign-use-saved');
  await expect(page.locator('.annot-image')).toHaveCount(1);
  await page.click('#btn-annot-done');
  await page.click('#btn-sign');
  await page.click('#btn-sign-forget');
  await page.click('#confirm-ok');
  await expect(page.locator('#saved-sign')).toBeHidden();
  await page.click('#btn-sign-cancel');
  await page.reload();
  await page.waitForSelector('body.ready');
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-sign');
  await expect(page.locator('#saved-sign')).toBeHidden();
});

for (const [lang, suffix] of [['fr', '-modifie'], ['de', '-bearbeitet'], ['en', '-edited']]) {
  test(`10. save a copy with the translated suffix (${lang}); original untouched`, async ({ app: { page } }) => {
    const original = fixture('multi.pdf');
    const hashBefore = await sha256(original);
    await page.selectOption('#lang-select', lang);
    await openPdf(page, 'multi.pdf');
    await page.click('#btn-text');
    await page.click('#btn-annot-done');
    const out = await save(page);
    expect(out.name).toBe(`multi${suffix}.pdf`);
    expect(await sha256(original)).toBe(hashBefore);
    expect(await sha256(out.path)).not.toBe(hashBefore);
    // The source bytes kept in memory are unchanged too: a second export gives the same pages.
    const again = await save(page);
    expect((await inspectPdf(again.bytes)).length).toBe(4);
  });
}
