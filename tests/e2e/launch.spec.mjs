// Opening PDFs from the system: "Open with" (launchQueue / file_handlers) and "Share" (share_target).
import { readFile } from 'node:fs/promises';
import { test, expect, fixture, save, inspectPdf } from './helpers.mjs';

test('24a. "Open with": files from the launch queue open in the app', async ({ app: { page } }) => {
  const bytes = [...await readFile(fixture('multi.pdf'))];
  await page.addInitScript(() => {
    // Chromium has a real (empty) launch queue: replace it to hand files over like the system does.
    Object.defineProperty(window, 'launchQueue', { configurable: true, value: { setConsumer(fn) { window.__launch = fn; } } });
  });
  await page.reload();
  await page.waitForSelector('body.ready');
  await page.evaluate(async (data) => {
    const file = new File([new Uint8Array(data)], 'Prüfung ß.pdf', { type: 'application/pdf' });
    await window.__launch({ files: [{ kind: 'file', getFile: async () => file }] });
  }, bytes);
  await expect(page.locator('#page-indicator')).toHaveText('1 / 4');
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read');
  await page.click('#btn-mode');
  const out = await save(page);
  // The copy is named after the opened file (accents and ß kept).
  await expect(page.locator('#toast')).toContainText('Prüfung ß-edited.pdf');
  expect(await inspectPdf(out.bytes)).toHaveLength(4);
});

test('24b. "Share" to the app: the service worker receives the PDF locally and the app opens it', async ({ app: { page, server } }) => {
  await page.evaluate(() => navigator.serviceWorker.ready);
  if (!(await page.evaluate(() => !!navigator.serviceWorker.controller))) {
    await page.reload();
    await page.waitForSelector('body.ready');
  }
  await expect.poll(() => page.evaluate(() => !!navigator.serviceWorker.controller)).toBe(true);
  // What the system does when sharing: a multipart POST navigation to the share_target action
  // (sent from a blank page: the app's own CSP forbids forms, which the system share is not subject to).
  const action = new URL('share-target', server.url).href;
  await page.goto('about:blank');
  await page.setContent(`<form method="POST" enctype="multipart/form-data" action="${action}"><input type="file" name="pdf" id="share-file"></form>`);
  await page.setInputFiles('#share-file', fixture('multi.pdf'));
  server.hits.length = 0;
  await Promise.all([page.waitForURL(/pdf-editor\//), page.evaluate(() => document.querySelector('form').submit())]);
  await page.waitForSelector('body.ready');
  await expect(page.locator('#page-indicator')).toHaveText('1 / 4');
  expect(server.hits.filter((h) => String(h).includes('share-target')), 'the PDF never reaches the server').toEqual([]);
  await expect.poll(() => page.evaluate(() => location.search)).toBe(''); // address cleaned up
  expect(await page.evaluate(async () => (await (await caches.open('pdf-editor-share')).keys()).length), 'shared copy removed').toBe(0);
});
