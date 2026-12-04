import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');
const LANGS = ['de', 'en', 'fr'];
const load = async (l) => JSON.parse(await readFile(join(root, 'locales', `${l}.json`), 'utf8'));
const placeholders = (s) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();

test('all locale files have exactly the same keys', async () => {
  const dicts = Object.fromEntries(await Promise.all(LANGS.map(async (l) => [l, await load(l)])));
  const ref = Object.keys(dicts.en).sort();
  for (const l of LANGS) {
    const keys = Object.keys(dicts[l]).sort();
    const missing = ref.filter((k) => !keys.includes(k));
    const extra = keys.filter((k) => !ref.includes(k));
    assert.deepEqual({ lang: l, missing, extra }, { lang: l, missing: [], extra: [] });
  }
});

test('no empty translation and identical placeholders in every language', async () => {
  const dicts = Object.fromEntries(await Promise.all(LANGS.map(async (l) => [l, await load(l)])));
  for (const key of Object.keys(dicts.en)) {
    for (const l of LANGS) {
      assert.ok(String(dicts[l][key]).trim(), `${l}:${key} is empty`);
      assert.deepEqual(placeholders(dicts[l][key]), placeholders(dicts.en[key]), `${l}:${key} placeholders`);
    }
  }
});

test('every key used in the code exists, and every key is used', async () => {
  const en = await load('en');
  const html = await readFile(join(root, 'index.html'), 'utf8');
  const js = (await Promise.all(['app.js', 'i18n.js'].map((f) => readFile(join(root, f), 'utf8')))).join('\n');
  const used = new Set();
  for (const m of html.matchAll(/data-i18n(?:-[a-z]+)?="([^"]+)"/g)) used.add(m[1]);
  for (const m of js.matchAll(/\b(?:t|showError|busy|AppError)\(\s*'([a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
  for (const m of js.matchAll(/'((?:annot|error|toast|confirm)\.[a-zA-Z0-9_.]+)'/g)) used.add(m[1]);
  const missing = [...used].filter((k) => !(k in en));
  assert.deepEqual(missing, [], 'keys used in code but missing from locales');
  const unused = Object.keys(en).filter((k) => !used.has(k) && !js.includes(`'${k}'`));
  assert.deepEqual(unused, [], 'keys never used');
});

test('one manifest per language, named and described from the locale', async () => {
  for (const l of LANGS) {
    const dict = await load(l);
    const m = JSON.parse(await readFile(join(root, `manifest.${l}.webmanifest`), 'utf8'));
    assert.equal(m.lang, l);
    assert.equal(m.name, dict['app.name']);
    assert.equal(m.short_name, dict['app.shortName']);
    assert.equal(m.description, dict['app.description']);
    assert.equal(m.start_url, './');
    assert.equal(m.scope, './');
    for (const icon of m.icons) assert.ok(!icon.src.startsWith('/'), 'icon paths must be relative');
    // Offered by the system for PDFs: "Open with" (file handler) and "Share" (share target).
    assert.deepEqual(m.file_handlers, [{ action: './', accept: { 'application/pdf': ['.pdf'] }, launch_type: 'single-client' }]);
    assert.equal(m.share_target.action, './share-target');
    assert.equal(m.share_target.method, 'POST');
    assert.equal(m.share_target.enctype, 'multipart/form-data');
    assert.deepEqual(m.share_target.params.files, [{ name: 'pdf', accept: ['application/pdf', '.pdf'] }]);
  }
});

test('date formats per language', async () => {
  assert.equal((await load('fr'))['format.date'], 'DD/MM/YYYY');
  assert.equal((await load('de'))['format.date'], 'DD.MM.YYYY');
  assert.equal((await load('en'))['format.date'], 'DD/MM/YYYY');
});

test('file suffixes', async () => {
  assert.equal((await load('fr'))['file.suffix'], '-modifie');
  assert.equal((await load('de'))['file.suffix'], '-bearbeitet');
  assert.equal((await load('en'))['file.suffix'], '-edited');
});

test('no hard-coded user-visible strings in app.js (textContent / alert / confirm literals)', async () => {
  const js = (await readFile(join(root, 'app.js'), 'utf8'))
    .split('\n').filter((l) => !l.includes('i18n-ignore')).join('\n');
  assert.doesNotMatch(js, /\b(alert|confirm|prompt)\(/, 'native dialogs are not translatable');
  assert.doesNotMatch(js, /textContent\s*=\s*['"`][^'"`\s]/, 'literal textContent');
  assert.doesNotMatch(js, /setAttribute\('aria-label',\s*['"`]/, 'literal aria-label');
});
