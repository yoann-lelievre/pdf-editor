import { test as base } from '@playwright/test';
import { test, expect, openPdf, typeText } from './helpers.mjs';

for (const [locale, expected] of [['de-DE', 'de'], ['fr-CA', 'fr'], ['en-GB', 'en'], ['es-ES', 'en'], ['ja-JP', 'en']]) {
  test.describe(`detection ${locale}`, () => {
    test.use({ locale });
    test(`11a. first launch with ${locale} -> ${expected}`, async ({ app: { page } }) => {
      await expect(page.locator('html')).toHaveAttribute('lang', expected);
      await expect(page.locator('#lang-select')).toHaveValue(expected);
      await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', `manifest.${expected}.webmanifest`);
    });
  });
}

test('11b. switching language is immediate, keeps the open document, persists', async ({ app: { page } }) => {
  await openPdf(page, 'multi.pdf');
  await page.click('#btn-text');
  await typeText(page, 'Bonjour');
  await page.click('#btn-annot-done');
  await page.locator('#thumbs .thumb-btn').nth(2).click();
  const navigations = [];
  page.on('framenavigated', (f) => { if (f === page.mainFrame()) navigations.push(f.url()); });

  await page.selectOption('#lang-select', 'de');
  await expect(page.locator('html')).toHaveAttribute('lang', 'de');
  await expect(page.locator('#btn-save span')).toHaveText('Speichern');
  await expect(page.locator('#btn-save')).toHaveAttribute('aria-label', 'Bearbeitete Kopie speichern');
  await expect(page.locator('#page-scroll')).toHaveAttribute('aria-label', 'Dokument durchblättern');
  await expect(page.locator('#thumbs .thumb-btn').first()).toHaveAttribute('aria-label', /^Seite 1 von 4/);
  await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', 'manifest.de.webmanifest');
  await expect(page).toHaveTitle('PDF-Editor');
  await expect(page.locator('meta[name="description"]')).toHaveAttribute('content', /PDFs direkt auf dem Gerät/);
  // Document still there, same page selected, annotation kept.
  await expect(page.locator('#page-indicator')).toHaveText('3 / 4');
  await page.locator('#thumbs .thumb-btn').nth(0).click();
  await expect(page.locator('.annot-text')).toHaveText('Bonjour');
  expect(navigations, 'no reload').toEqual([]);

  await page.selectOption('#lang-select', 'fr');
  await expect(page.locator('#btn-delete-page span')).toHaveText('Supprimer la page');
  await page.click('#btn-delete-page');
  await expect(page.locator('#confirm-title')).toHaveText('Supprimer la page ?');
  await expect(page.locator('#confirm-cancel')).toHaveText('Annuler');
  await page.click('#confirm-cancel');

  await page.reload();
  await page.waitForSelector('body.ready');
  await expect(page.locator('html')).toHaveAttribute('lang', 'fr');
  await expect(page.locator('#lang-select')).toHaveValue('fr');
});

test('11c. the served manifest matches the active language', async ({ app: { page, server } }) => {
  for (const lang of ['de', 'en', 'fr']) {
    await page.selectOption('#lang-select', lang);
    await expect(page.locator('link[rel="manifest"]')).toHaveAttribute('href', `manifest.${lang}.webmanifest`);
    const href = await page.locator('link[rel="manifest"]').getAttribute('href');
    const res = await page.request.get(new URL(href, server.url).href);
    const m = await res.json();
    expect(m.lang).toBe(lang);
    expect(m.start_url).toBe('./');
  }
});
