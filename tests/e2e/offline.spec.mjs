import { test, expect, openPdf, save, inspectPdf, typeText } from './helpers.mjs';

async function waitForSwControl(page) {
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload();
    await page.waitForSelector('body.ready');
  }
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
}

async function useTheApp(page) {
  await openPdf(page, 'multi.pdf');
  await page.setInputFiles('#file-add', (await import('./helpers.mjs')).fixture('merge.pdf'));
  await expect(page.locator('#thumbs .thumb')).toHaveCount(6);
  await page.locator('#thumbs .thumb-btn').first().click();
  await page.click('#btn-text');
  await typeText(page, 'Hors ligne é ß');
  await page.click('#btn-annot-done');
  await page.click('#btn-date');
  await page.click('#btn-annot-done');
  await page.selectOption('#lang-select', 'de');
  await page.selectOption('#lang-select', 'en');
  await page.locator('#thumbs .thumb-btn').nth(4).click();
  await expect(page.locator('#page-indicator')).toHaveText('5 / 6');
  const out = await save(page);
  const pages = await inspectPdf(out.bytes);
  expect(pages).toHaveLength(6);
  expect(pages[0].text).toContain('Hors ligne é ß');
}

test('12a. zero network requests while using the app (everything served by the service worker)', async ({ app: { page, server } }) => {
  await waitForSwControl(page);
  const external = [];
  const notFromSw = [];
  page.context().on('request', (r) => { if (!r.url().startsWith(server.url) && !r.url().startsWith('blob:') && !r.url().startsWith('data:')) external.push(r.url()); });
  page.on('response', (r) => { if (r.url().startsWith('http') && !r.fromServiceWorker()) notFromSw.push(r.url()); });
  server.hits.length = 0;
  await useTheApp(page);
  expect(external, 'no request to another origin').toEqual([]);
  expect(server.hits, 'the server received no request while the app was used').toEqual([]);
  expect(notFromSw).toEqual([]);
});

test('12b. works offline after the first visit (network cut, then reload)', async ({ app: { page }, context }) => {
  await waitForSwControl(page);
  await context.setOffline(true);
  await page.reload();
  await page.waitForSelector('body.ready');
  await expect(page.locator('#btn-open')).toBeVisible();
  await useTheApp(page);
  // Big/rare assets precached too (CMaps, standard fonts, wasm decoders).
  const cached = await page.evaluate(async () => {
    const keys = await caches.keys();
    const c = await caches.open(keys.find((k) => k.startsWith('pdf-editor-')));
    return (await c.keys()).map((r) => new URL(r.url).pathname);
  });
  expect(cached.some((p) => p.endsWith('/vendor/pdfjs/cmaps/UniJIS-UCS2-H.bcmap'))).toBe(true);
  expect(cached.some((p) => p.endsWith('/vendor/pdfjs/wasm/openjpeg.wasm'))).toBe(true);
  expect(cached.some((p) => p.endsWith('/locales/de.json'))).toBe(true);
  await context.setOffline(false);
});
