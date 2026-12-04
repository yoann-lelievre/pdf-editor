import { PDFDocument, PDFName, PDFDict } from '@cantoo/pdf-lib';
import { test, expect, openPdf, typeText, save, inspectPdf, settled } from './helpers.mjs';

const LABEL = '.annot.editing .annot-label';
const isEditorFocused = (page) => page.evaluate(() => {
  const a = document.activeElement;
  return !!a && a.matches('.annot.editing .annot-label') && a.isContentEditable;
});

test('17a. the text keeps the focus (keyboard stays open) after every formatting action', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.tap('#btn-text');
  await expect(page.locator(LABEL)).toBeVisible();
  expect(await isEditorFocused(page)).toBe(true);
  await typeText(page, 'Bonjour');
  const actions = [
    ['#btn-size-up'], ['#btn-size-down'], ['#btn-bold'], ['#btn-italic'],
    ['#btn-color', '#color-menu [data-value="#b91c1c"]'],
    ['#btn-align', '#align-menu [data-value="center"]'],
  ];
  for (const steps of actions) {
    for (const sel of steps) {
      await page.tap(sel);
      expect(await isEditorFocused(page), `focus after ${sel}`).toBe(true);
    }
  }
  // The caret still works: typing goes on at the end of the text.
  await page.keyboard.type(' ß');
  await expect(page.locator(LABEL)).toHaveText('Bonjour ß');
  await expect(page.locator('#btn-bold')).toHaveAttribute('aria-pressed', 'true');
  await expect(page.locator('#btn-italic')).toHaveAttribute('aria-pressed', 'true');
  const style = await page.locator('.annot.editing').evaluate((n) => {
    const s = getComputedStyle(n);
    return { weight: s.fontWeight, italic: s.fontStyle, color: s.color, align: s.textAlign };
  });
  expect(style).toEqual({ weight: '700', italic: 'italic', color: 'rgb(185, 28, 28)', align: 'center' });
  // No native control in the bar could take the focus.
  expect(await page.locator('#formatbar input, #formatbar select, #formatbar textarea').count()).toBe(0);
});

test('17b. with the virtual keyboard open, the format bar sits above it and the edited text stays visible', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.tap('#btn-zoom');
  await page.tap('#btn-zoom-width');
  await settled(page);
  await page.tap('#btn-text');
  await expect(page.locator(LABEL)).toBeVisible();
  // Emulate the keyboard: the visual viewport shrinks, the layout viewport does not (iOS behaviour).
  const kbTop = await page.evaluate(() => {
    const vv = window.visualViewport;
    const h = Math.round(innerHeight * 0.55);
    Object.defineProperty(vv, 'height', { configurable: true, get: () => h });
    Object.defineProperty(vv, 'offsetTop', { configurable: true, get: () => 0 });
    vv.dispatchEvent(new Event('resize'));
    return h;
  });
  await expect(page.locator('body')).toHaveClass(/keyboard-open/);
  await page.waitForTimeout(100);
  const check = async () => {
    const r = await page.evaluate(() => {
      const box = (s) => document.querySelector(s).getBoundingClientRect().toJSON();
      return { bar: box('#formatbar'), text: box('.annot.editing'), stage: box('#stage') };
    });
    expect(Math.abs(r.bar.bottom - kbTop), 'bar right above the keyboard').toBeLessThan(2);
    expect(r.text.bottom, 'text above the bar').toBeLessThanOrEqual(r.bar.top);
    expect(r.text.top, 'text below the top of the view').toBeGreaterThanOrEqual(r.stage.top);
  };
  await check();
  await page.tap('#btn-size-up');
  await page.keyboard.type(' encore');
  await page.waitForTimeout(100);
  await check();
  expect(await isEditorFocused(page)).toBe(true);
});

test('17c. multi-line text, bold italic, colour and alignment are kept in the saved copy', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.tap('#btn-text');
  await typeText(page, 'Première ligne');
  await page.keyboard.press('Enter');
  await page.keyboard.type('Zwei');
  await expect(page.locator(LABEL)).toHaveText(/Première ligne\s+Zwei/);
  await page.tap('#btn-bold');
  await page.tap('#btn-italic');
  await page.tap('#btn-color');
  await page.tap('#color-menu [data-value="#1d4ed8"]');
  await page.tap('#btn-align');
  await page.tap('#align-menu [data-value="right"]');
  await page.tap('#btn-annot-done');
  await expect(page.locator('.annot.editing')).toHaveCount(0);
  const out = await save(page);
  const [p1] = await inspectPdf(out.bytes);
  const l1 = p1.items.find((i) => i.str === 'Première ligne');
  const l2 = p1.items.find((i) => i.str === 'Zwei');
  expect(l1 && l2).toBeTruthy();
  expect(l2.y - l1.y).toBeCloseTo(14 * 1.2, 0); // second line below the first
  expect(Math.abs((l1.x + l1.w) - (l2.x + l2.w)), 'right-aligned').toBeLessThan(1);
  const doc = await PDFDocument.load(out.bytes);
  const fonts = doc.getPage(0).node.Resources().lookup(PDFName.of('Font'), PDFDict);
  const names = fonts.values().map((ref) => doc.context.lookup(ref).get(PDFName.of('BaseFont')).toString());
  expect(names).toContain('/Helvetica-BoldOblique');
  const { getDocument, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: out.bytes.slice(), isEvalSupported: false, verbosity: 0 });
  const ops = await (await (await task.promise).getPage(1)).getOperatorList();
  const fills = ops.fnArray.flatMap((fn, k) => (fn === OPS.setFillRGBColor ? [String(ops.argsArray[k][0])] : []));
  expect(fills).toContain('#1d4ed8');
  await task.destroy();
});

test('17d. a second tap on an existing text edits it in place; one tap only selects it', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.tap('#btn-text');
  await typeText(page, 'Avant');
  await page.tap('#btn-annot-done');
  await expect(page.locator('.annot.selected')).toHaveCount(0);
  const text = page.locator('.annot-text');
  await text.tap();
  await expect(text).toHaveClass(/selected/);
  await expect(page.locator('.annot.editing')).toHaveCount(0);
  await text.tap();
  await expect(page.locator(LABEL)).toBeVisible();
  expect(await isEditorFocused(page)).toBe(true);
  await page.keyboard.type(' après');
  await expect(page.locator(LABEL)).toHaveText('Avant après');
  await page.screenshot({ path: test.info().outputPath('formatbar.png') });
});
