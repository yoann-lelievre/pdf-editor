// Runs the UI in each language and looks for clipped or overflowing text (German labels are longest).
import { test, expect, openPdf } from './helpers.mjs';

async function findClipped(page) {
  return page.evaluate(() => {
    const issues = [];
    const vw = document.documentElement.clientWidth;
    const visible = (el) => {
      const s = getComputedStyle(el);
      const r = el.getBoundingClientRect();
      return s.visibility !== 'hidden' && s.display !== 'none' && r.width > 0 && r.height > 0 && !el.closest('[hidden]');
    };
    const sel = 'button, label, h1, h2, p, .tool span, .tb span, select, .page-indicator, .size-value, [role="tab"], #toast span';
    for (const el of document.querySelectorAll(sel)) {
      if (!visible(el) || el.closest('.drag-ghost') || el.closest('.annot-layer')) continue;
      const r = el.getBoundingClientRect();
      const name = `${el.tagName.toLowerCase()}#${el.id || ''}.${el.className || ''} "${(el.textContent || '').trim().slice(0, 40)}"`;
      if (el.scrollWidth > el.clientWidth + 1 && getComputedStyle(el).overflowX !== 'visible') issues.push(`clipped-x ${name}`);
      if (el.scrollHeight > el.clientHeight + 1 && getComputedStyle(el).overflowY !== 'visible' && el.tagName !== 'SELECT') issues.push(`clipped-y ${name}`);
      if (r.right > vw + 1 || r.left < -1) {
        if (!el.closest('.thumbs-wrap') && !el.closest('.toolbar')) issues.push(`offscreen ${name}`);
      }
      // Text overflowing its own button.
      if (el.matches('.tool span, .tb span')) {
        const btn = el.closest('button').getBoundingClientRect();
        if (r.right > btn.right + 1 || r.left < btn.left - 1) issues.push(`overflows-button ${name}`);
      }
    }
    for (const b of document.querySelectorAll('button, select, input[type=checkbox], [role=tab]')) {
      if (!visible(b)) continue;
      const r = (b.type === 'checkbox' ? b.closest('label') : b).getBoundingClientRect();
      if (r.height < 43.5 || r.width < 43.5) issues.push(`small-target ${b.id || b.className} ${Math.round(r.width)}x${Math.round(r.height)}`);
    }
    if (document.documentElement.scrollWidth > vw + 1) issues.push('page scrolls horizontally');
    return issues;
  });
}

for (const lang of ['de', 'fr', 'en']) {
  test(`13. no clipped text, 44px targets (${lang})`, async ({ app: { page } }, info) => {
    await page.selectOption('#lang-select', lang);
    const shots = [];
    const check = async (state) => {
      await page.waitForTimeout(150);
      shots.push(await page.screenshot({ path: info.outputPath(`${lang}-${state}.png`) }));
      return (await findClipped(page)).map((i) => `[${state}] ${i}`);
    };
    const issues = [];
    issues.push(...await check('empty'));
    await openPdf(page, 'multi.pdf');
    issues.push(...await check('editor'));
    await page.click('#btn-text');
    issues.push(...await check('selection'));
    await page.click('#btn-annot-done');
    await page.click('#btn-sign');
    issues.push(...await check('signature-draw'));
    await page.click('#tab-import');
    issues.push(...await check('signature-import'));
    await page.click('#btn-sign-cancel');
    await page.click('#btn-delete-page');
    issues.push(...await check('confirm'));
    await page.click('#confirm-cancel');
    expect(issues).toEqual([]);
  });
}
