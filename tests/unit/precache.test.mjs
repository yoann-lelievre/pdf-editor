import { test } from 'node:test';
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computePrecache } from '../../scripts/precache.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..', '..');

test('service-worker precache list and revision are up to date (run `pnpm run precache`)', async () => {
  const sw = await readFile(join(root, 'service-worker.js'), 'utf8');
  const { files, revision } = await computePrecache();
  assert.match(sw, new RegExp(`const REVISION = '${revision}';`));
  for (const f of files) assert.ok(sw.includes(`'${f}'`), `missing ${f}`);
});

test('all paths are relative (app works under /pdf-editor/)', async () => {
  const html = await readFile(join(root, 'index.html'), 'utf8');
  for (const m of html.matchAll(/(?:href|src)="([^"#][^"]*)"/g)) {
    assert.ok(!m[1].startsWith('/') && !/^https?:/.test(m[1]), `absolute URL in index.html: ${m[1]}`);
  }
  const sw = await readFile(join(root, 'service-worker.js'), 'utf8');
  assert.doesNotMatch(sw, /'\/[a-z]/i, 'absolute path in service worker');
});

test('no external origins referenced by app code', async () => {
  for (const f of ['index.html', 'app.js', 'i18n.js', 'styles.css', 'service-worker.js']) {
    const src = await readFile(join(root, f), 'utf8');
    const urls = [...src.matchAll(/https?:\/\/[^\s'")]+/g)].map((m) => m[0])
      .filter((u) => !u.startsWith('http://www.w3.org/'));
    assert.deepEqual(urls, [], `${f} references external URLs`);
  }
});
