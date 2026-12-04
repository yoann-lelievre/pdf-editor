import { test as base, expect } from '@playwright/test';
import { readFile } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join } from 'node:path';
import { startServer, BASE } from '../../scripts/serve.mjs';
import { OUT as FIXTURES } from '../fixtures/make-fixtures.mjs';

export { expect, FIXTURES };
export const fixture = (name) => join(FIXTURES, name);
export const sha256 = async (path) => createHash('sha256').update(await readFile(path)).digest('hex');

/** Each worker gets its own static server (served under /pdf-editor/ like GitHub Pages). */
export const test = base.extend({
  server: [async ({}, use) => {
    const s = await startServer(0);
    await use({ ...s, url: `http://127.0.0.1:${s.port}${BASE}` });
    s.server.close();
  }, { scope: 'worker' }],
  app: async ({ page, server }, use) => {
    const errors = [];
    page.on('pageerror', (e) => errors.push(e.message));
    page.on('console', (m) => { if (m.type() === 'error') errors.push(m.text()); });
    await page.goto(server.url);
    await page.waitForSelector('body.ready');
    await use({ page, server, errors });
    expect(errors, 'no JS errors').toEqual([]);
  },
});

export async function openPdf(page, name, { edit = true } = {}) {
  await page.setInputFiles('#file-open', fixture(name));
  await expect(page.locator('#editor')).toBeVisible();
  await expect(page.locator('#page-indicator')).toHaveText(/^1 \/ \d+$/);
  await expect(page.locator('#page')).toHaveAttribute('data-page-id', /.+/); // first page rendered
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'read'); // documents open in reading mode
  if (edit) await editMode(page);
}

export async function editMode(page) {
  await page.click('#btn-mode');
  await expect(page.locator('body')).toHaveAttribute('data-mode', 'edit');
  await settled(page);
}

/** No re-render pending (the toolbar appearing resizes the view). */
export async function settled(page) {
  await page.waitForTimeout(200); // ResizeObserver + debounce
  await expect(page.locator('#page')).not.toHaveAttribute('data-stale', '1');
}

export async function addPdfs(page, names) {
  await page.setInputFiles('#file-add', names.map(fixture));
}

export async function thumbOrder(page) {
  return page.locator('#thumbs .thumb-btn').evaluateAll((btns) => btns.map((b) => b.getAttribute('aria-label')));
}

/** Real touch sequence through CDP (pointerType "touch"), optional long-press before moving. */
export async function touchDrag(page, from, to, { hold = 0, steps = 15 } = {}) {
  const cdp = await page.context().newCDPSession(page);
  const send = (type, pts) => cdp.send('Input.dispatchTouchEvent', { type, touchPoints: pts });
  await send('touchStart', [{ x: from.x, y: from.y, id: 1 }]);
  if (hold) await page.waitForTimeout(hold);
  for (let i = 1; i <= steps; i++) {
    const x = from.x + ((to.x - from.x) * i) / steps;
    const y = from.y + ((to.y - from.y) * i) / steps;
    await send('touchMove', [{ x, y, id: 1 }]);
    await page.waitForTimeout(16);
  }
  await page.waitForTimeout(50);
  await send('touchEnd', []);
  await cdp.detach();
}

/** A point on the stage over the bare page (no field, object or image hint under it). */
export async function freeStagePoint(page) {
  return page.evaluate(() => {
    const r = document.getElementById('stage').getBoundingClientRect();
    for (const fy of [0.5, 0.35, 0.65, 0.2, 0.8, 0.9]) {
      for (const fx of [0.5, 0.3, 0.7]) {
        const x = r.left + r.width * fx;
        const y = r.top + r.height * fy;
        const hit = document.elementFromPoint(x, y);
        if (hit && hit.closest('#stage') && !hit.closest('.annot, .form-field, .pdf-image-hint, button')) return { x, y };
      }
    }
    throw new Error('no free point on the stage');
  });
}

/** One-finger horizontal swipe on the page: 'next' (to the left) or 'prev' (to the right). */
export async function swipe(page, dir, { distance = 160, from = null } = {}) {
  const p = from || await freeStagePoint(page);
  const dx = dir === 'next' ? -distance : distance;
  await touchDrag(page, p, { x: p.x + dx, y: p.y + 4 }, { steps: 6 });
}

export const center = async (locator) => {
  const b = await locator.boundingBox();
  return { x: b.x + b.width / 2, y: b.y + b.height / 2 };
};

/** Click Save and return the downloaded copy. */
export async function save(page, { form = null, password = null } = {}) {
  const [download] = await Promise.all([page.waitForEvent('download'), (async () => {
    await page.click('#btn-save');
    await expect(page.locator('#dlg-save')).toBeVisible();
    await expect(page.locator('#save-form-options')).toBeVisible({ visible: !!form });
    if (form) await page.locator(form === 'flatten' ? '#save-form-flatten' : '#save-form-keep').check();
    if (password) {
      await page.locator('#save-protect-on').check();
      await page.fill('#save-pw', password);
      await page.fill('#save-pw2', password);
    }
    await page.click('#save-ok');
  })()]);
  const path = await download.path();
  return { name: download.suggestedFilename(), path, bytes: new Uint8Array(await readFile(path)) };
}

/** Parse a PDF with PDF.js in Node: per page, the visual size and text items in visual coords. */
export async function inspectPdf(bytes) {
  const { getDocument, Util, OPS } = await import('pdfjs-dist/legacy/build/pdf.mjs');
  const task = getDocument({ data: bytes.slice(), isEvalSupported: false, verbosity: 0 });
  const pdf = await task.promise;
  const pages = [];
  for (let i = 1; i <= pdf.numPages; i++) {
    const p = await pdf.getPage(i);
    const vp = p.getViewport({ scale: 1 });
    const tc = await p.getTextContent();
    const items = tc.items.filter((it) => it.str.trim()).map((it) => {
      const m = Util.transform(vp.transform, it.transform);
      return { str: it.str, x: m[4], y: m[5], w: it.width, a: m[0], b: m[1], c: m[2], d: m[3] };
    });
    const ops = await p.getOperatorList();
    const images = [];
    let ctm = [1, 0, 0, 1, 0, 0];
    const stack = [];
    ops.fnArray.forEach((fn, k) => {
      if (fn === OPS.save) stack.push(ctm);
      else if (fn === OPS.restore) ctm = stack.pop() || [1, 0, 0, 1, 0, 0];
      else if (fn === OPS.transform) ctm = Util.transform(ctm, ops.argsArray[k]);
      else if (fn === OPS.paintImageXObject) {
        const m = Util.transform(vp.transform, ctm);
        // Unit square corners -> visual space bounding box.
        const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => [m[0] * u + m[2] * v + m[4], m[1] * u + m[3] * v + m[5]]);
        const xs = pts.map((q) => q[0]); const ys = pts.map((q) => q[1]);
        images.push({ x: Math.min(...xs), y: Math.min(...ys), w: Math.max(...xs) - Math.min(...xs), h: Math.max(...ys) - Math.min(...ys) });
      }
    });
    pages.push({ w: vp.width, h: vp.height, rotate: p.rotate, items, images, text: items.map((t) => t.str).join(' ') });
  }
  await task.destroy();
  return pages;
}

/** Position of an annotation in visual PDF points, read from the DOM. */
export async function annotBox(page, selector, visualWidth) {
  return page.evaluate(({ selector, visualWidth }) => {
    const pageEl = document.getElementById('page').getBoundingClientRect();
    const r = document.querySelector(selector).getBoundingClientRect();
    const k = pageEl.width / visualWidth;
    return { x: (r.left - pageEl.left) / k, y: (r.top - pageEl.top) / k, w: r.width / k, h: r.height / k };
  }, { selector, visualWidth });
}

export function todayIn(lang) {
  const d = new Date();
  const dd = String(d.getDate()).padStart(2, '0');
  const mm = String(d.getMonth() + 1).padStart(2, '0');
  return lang === 'de' ? `${dd}.${mm}.${d.getFullYear()}` : `${dd}/${mm}/${d.getFullYear()}`;
}

/** Two-finger pinch through CDP around `c`, fingers going from distance d0 to d1. */
export async function pinch(page, c, d0, d1, steps = 10) {
  const cdp = await page.context().newCDPSession(page);
  const pts = (d) => [{ x: c.x - d / 2, y: c.y, id: 1 }, { x: c.x + d / 2, y: c.y, id: 2 }];
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: pts(d0) });
  for (let i = 1; i <= steps; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: pts(d0 + ((d1 - d0) * i) / steps) });
    await page.waitForTimeout(16);
  }
  await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
  await cdp.detach();
}

/** Two quick taps at the same spot. */
export async function doubleTap(page, c) {
  const cdp = await page.context().newCDPSession(page);
  for (let i = 0; i < 2; i++) {
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [{ x: c.x, y: c.y, id: 1 }] });
    await cdp.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] });
    await page.waitForTimeout(80);
  }
  await cdp.detach();
}

/** Displayed page metrics: CSS size, canvas bitmap size, device pixel ratio. */
export async function pageMetrics(page) {
  return page.evaluate(() => {
    const r = document.getElementById('page').getBoundingClientRect();
    const c = document.getElementById('page-canvas');
    return { w: r.width, h: r.height, cw: c.width, ch: c.height, dpr: window.devicePixelRatio,
      transform: document.getElementById('page').style.transform, stale: !!document.getElementById('page').dataset.stale };
  });
}

/** Wait until the main page has been re-rendered (bitmap swapped, no gesture transform). */
export async function waitRendered(page, predicate) {
  await expect.poll(async () => {
    const m = await pageMetrics(page);
    return !m.transform && !m.stale && predicate(m);
  }, { timeout: 10_000 }).toBe(true);
}

/** Type into the text annotation being edited in place (contenteditable). */
export async function typeText(page, text) {
  await page.locator('.annot.editing .annot-label').fill(text);
}
