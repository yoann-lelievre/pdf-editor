import { PDFDocument } from '@cantoo/pdf-lib';
import { test, expect, save, inspectPdf, fixture, sha256, editMode, typeText } from './helpers.mjs';
import { PROTECTED_PASSWORD } from '../fixtures/make-fixtures.mjs';

const textOf = async (bytes, password) => {
  const { getDocument } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: bytes.slice(), password, isEvalSupported: false, verbosity: 0 });
  const pdf = await task.promise;
  const text = (await (await pdf.getPage(1)).getTextContent()).items.map((i) => i.str).join(' ');
  await task.destroy();
  return text;
};

test('20a. a protected PDF asks for its password (again if wrong), then opens; its copy is readable', async ({ app: { page } }) => {
  const original = await sha256(fixture('protected.pdf'));
  await page.setInputFiles('#file-open', fixture('protected.pdf'));
  await expect(page.locator('#dlg-password')).toBeVisible();
  await expect(page.locator('#password-message')).toContainText('protected.pdf');
  await expect(page.locator('#password-error')).toBeHidden();
  await page.fill('#password-input', 'wrong');
  await page.click('#password-ok');
  await expect(page.locator('#password-error')).toBeVisible();
  await expect(page.locator('#password-input')).toHaveValue(''); // never kept, even when wrong
  await page.locator('#password-show').check();
  await expect(page.locator('#password-input')).toHaveAttribute('type', 'text');
  await page.fill('#password-input', PROTECTED_PASSWORD);
  await page.click('#password-ok');
  await expect(page.locator('#page-indicator')).toHaveText('1 / 2');
  await expect(page.locator('#page')).toHaveAttribute('data-page-id', /.+/);
  await editMode(page);
  await page.click('#btn-text');
  await typeText(page, 'Ajout');
  await page.click('#btn-annot-done');
  const out = await save(page);
  expect(await textOf(out.bytes)).toContain('SECRET P1'); // no password needed for the copy
  expect(await textOf(out.bytes)).toContain('Ajout');
  expect(await sha256(fixture('protected.pdf')), 'original untouched').toBe(original);
  // The password is nowhere in the page's storage.
  const stored = await page.evaluate(() => JSON.stringify({ ...localStorage }) + document.documentElement.outerHTML);
  expect(stored).not.toContain(PROTECTED_PASSWORD);
});

test('20b. cancelling the password leaves the app as it was', async ({ app: { page } }) => {
  await page.setInputFiles('#file-open', fixture('protected.pdf'));
  await expect(page.locator('#dlg-password')).toBeVisible();
  await page.locator('#dlg-password button[value="cancel"]').click();
  await expect(page.locator('#toast')).toContainText('protected.pdf');
  await expect(page.locator('#empty')).toBeVisible();
});

test('20c. owner-password-only PDF opens without prompt and exports readable', async ({ app: { page } }) => {
  await page.setInputFiles('#file-open', fixture('owner-only.pdf'));
  await expect(page.locator('#page-indicator')).toHaveText('1 / 2');
  await expect(page.locator('#dlg-password')).toBeHidden();
  await editMode(page);
  const out = await save(page);
  expect(await textOf(out.bytes)).toContain('SECRET P1');
});

test('20d. save a copy protected by an AES-256 password, with confirmation', async ({ app: { page } }) => {
  await page.setInputFiles('#file-open', fixture('multi.pdf'));
  await expect(page.locator('#page')).toHaveAttribute('data-page-id', /.+/);
  await editMode(page);
  await page.click('#btn-save');
  await page.locator('#save-protect-on').check();
  await expect(page.locator('#save-pw')).toBeVisible();
  // Empty, then mismatching confirmation: refused, the dialog stays open.
  await page.click('#save-ok');
  await expect(page.locator('#save-pw-error')).toBeVisible();
  await page.fill('#save-pw', 'Été-2024!');
  await page.fill('#save-pw2', 'Ete-2024!');
  await page.click('#save-ok');
  await expect(page.locator('#save-pw-error')).toContainText(/match/);
  await expect(page.locator('#dlg-save')).toBeVisible();
  await page.click('#save-cancel');
  await expect(page.locator('#dlg-save')).toBeHidden();

  const out = await save(page, { password: 'Été-2024!' });
  await expect(page.locator('#save-pw')).toHaveValue(''); // cleared after use
  const raw = Buffer.from(out.bytes).toString('latin1');
  expect(raw).toMatch(/\/V 5/);
  expect(raw).toMatch(/\/R 6/);
  expect(raw).toContain('/AESV3');
  await expect(PDFDocument.load(out.bytes)).rejects.toThrow(/encrypted/i);
  expect(await textOf(out.bytes, 'Été-2024!')).toContain('P1');
  const pages = await inspectPdf(await (await PDFDocument.load(out.bytes, { password: 'Été-2024!' })).save());
  expect(pages).toHaveLength(4);
});
