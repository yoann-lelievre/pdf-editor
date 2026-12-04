import { PDFDocument, PDFName, PDFDict } from '@cantoo/pdf-lib';
import { test, expect, openPdf, editMode, save, inspectPdf, fixture, sha256, settled, swipe } from './helpers.mjs';

const field = (page, name) => page.locator(`.form-field:has([aria-label*="${name}"]) :is(input, textarea, select)`).first();

async function fillAll(page) {
  await field(page, '“name”').fill('');
  await field(page, '“name”').pressSequentially('ABCDEFGHIJKLMN'); // maxLen 10
  await field(page, '“notes”').fill('Ligne un é\nZeile zwei ß');
  await field(page, '“agree”').check();
  await page.locator('.ff-radio input').nth(1).check();
  await field(page, '“country”').selectOption('Deutschland');
}

test('19a. form fields are filled on the page (maxLen, multi-line, read-only, choices) and kept fillable', async ({ app: { page } }) => {
  const original = await sha256(fixture('form.pdf'));
  await openPdf(page, 'form.pdf', { edit: false });
  await expect(page.locator('#toast')).toContainText('form');
  await expect(page.locator('#form-layer .form-field')).toHaveCount(8);
  expect(await page.locator('#form-layer').evaluate((n) => n.inert), 'read mode: not editable').toBe(true);
  await editMode(page);
  expect(await page.locator('#form-layer').evaluate((n) => n.inert)).toBe(false);
  await fillAll(page);
  await expect(field(page, '“name”')).toHaveValue('ABCDEFGHIJ');
  await expect(field(page, '“ref”')).toHaveValue('R-42');
  expect(await field(page, '“ref”').evaluate((n) => n.readOnly)).toBe(true);
  // Field box matches the PDF rectangle at any zoom level.
  for (const step of ['#btn-zoom-in', '#btn-zoom-in']) {
    await page.tap('#btn-zoom');
    await page.tap(step);
    await page.tap('#btn-zoom');
    await settled(page);
    const r = await page.evaluate(() => {
      const pg = document.getElementById('page').getBoundingClientRect();
      const f = document.querySelector('.ff-text').getBoundingClientRect();
      const k = pg.width / 595;
      return { x: (f.left - pg.left) / k, y: (f.top - pg.top) / k, w: f.width / k, h: f.height / k };
    });
    for (const [k, v] of Object.entries({ x: 59.5, y: 842 - 724.5, w: 221, h: 25 }) /* pdf-lib adds half the border */) expect(Math.abs(r[k] - v), k).toBeLessThan(0.6);
  }
  // Page 2 and back: values are kept (zoomed in: the swipe turns the page at the page edge).
  await page.locator('#stage').evaluate((s) => { s.scrollLeft = s.scrollWidth; });
  await swipe(page, 'next');
  await expect(page.locator('#page-indicator')).toHaveText('2 / 2');
  await field(page, '“page2”').fill('Seite zwei');
  await page.locator('#stage').evaluate((s) => { s.scrollLeft = 0; });
  await swipe(page, 'prev');
  await expect(field(page, '“name”')).toHaveValue('ABCDEFGHIJ');
  await expect(field(page, '“agree”')).toBeChecked();

  const out = await save(page, { form: 'keep' });
  const doc = await PDFDocument.load(out.bytes);
  const form = doc.getForm();
  expect(form.getTextField('name').getText()).toBe('ABCDEFGHIJ');
  expect(form.getTextField('notes').getText()).toBe('Ligne un é\nZeile zwei ß');
  expect(form.getTextField('ref').getText()).toBe('R-42');
  expect(form.getCheckBox('agree').isChecked()).toBe(true);
  expect(form.getRadioGroup('choice').getSelected()).toBe('b');
  expect(form.getDropdown('country').getSelected()).toEqual(['Deutschland']);
  expect(form.getTextField('page2').getText()).toBe('Seite zwei');
  expect(await sha256(fixture('form.pdf')), 'original untouched').toBe(original);
});

test('19b. flattening turns the answers into page content', async ({ app: { page } }) => {
  await openPdf(page, 'form.pdf');
  await fillAll(page);
  const out = await save(page, { form: 'flatten' });
  const doc = await PDFDocument.load(out.bytes);
  expect(doc.getForm().getFields()).toHaveLength(0);
  const [p1] = await inspectPdf(out.bytes);
  expect(p1.text).toContain('ABCDEFGHIJ');
  expect(p1.text).toContain('Deutschland');
});

test('19c. merged forms: fields of deleted pages are dropped, colliding names are renamed', async ({ app: { page } }) => {
  await openPdf(page, 'form.pdf');
  await page.setInputFiles('#file-add', fixture('form.pdf'));
  await expect(page.locator('#thumbs .thumb')).toHaveCount(4);
  await page.locator('#thumbs .thumb-btn').nth(1).click();
  await page.click('#btn-delete-page');
  await page.click('#confirm-ok');
  await expect(page.locator('#thumbs .thumb')).toHaveCount(3);
  await page.locator('#thumbs .thumb-btn').nth(1).click();
  await field(page, '“name”').fill('Zweite');
  const out = await save(page, { form: 'keep' });
  const doc = await PDFDocument.load(out.bytes);
  const names = doc.getForm().getFields().map((f) => f.getName()).sort();
  expect(names).toEqual(['agree', 'agree (2)', 'choice', 'choice (2)', 'country', 'country (2)', 'name', 'name (2)', 'notes', 'notes (2)', 'page2', 'ref', 'ref (2)']);
  expect(doc.getForm().getTextField('name (2)').getText()).toBe('Zweite');
  expect(doc.getForm().getTextField('name').getText() ?? '').toBe('');
});

test('19d. XFA forms are flagged; hybrid ones are filled through their AcroForm fields', async ({ app: { page } }) => {
  await openPdf(page, 'xfa-pure.pdf', { edit: false });
  await expect(page.locator('#toast')).toContainText('XFA');
  await expect(page.locator('#toast')).toHaveClass(/error/);
  await openPdf(page, 'xfa-hybrid.pdf');
  await expect(page.locator('#toast')).toContainText('XFA');
  await field(page, '“name”').fill('Hybride');
  const out = await save(page, { form: 'keep' });
  const doc = await PDFDocument.load(out.bytes, { preserveXFA: true });
  expect(doc.catalog.lookup(PDFName.of('AcroForm'), PDFDict).has(PDFName.of('XFA'))).toBe(false);
  expect(doc.getForm().getTextField('name').getText()).toBe('Hybride');
});
