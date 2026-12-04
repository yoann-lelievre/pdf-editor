// Regenerates the precache list (and a content revision) inside service-worker.js.
// Run automatically by `pnpm run vendor`; run `pnpm run precache` after editing app files.
import { readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname, relative, sep } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');

const APP_FILES = [
  'index.html', 'app.js', 'i18n.js', 'geometry.js', 'content-scan.js', 'styles.css',
  'manifest.de.webmanifest', 'manifest.en.webmanifest', 'manifest.fr.webmanifest',
];
const DIRS = ['locales', 'icons', 'vendor'];
const SKIP = /(^|\/)(LICENSE[^/]*|VERSIONS\.json|\.DS_Store)$/;

async function walk(dir, out) {
  const entries = await readdir(join(root, dir), { withFileTypes: true });
  for (const e of entries.sort((a, b) => a.name.localeCompare(b.name))) {
    const rel = `${dir}/${e.name}`;
    if (e.isDirectory()) await walk(rel, out);
    else if (!SKIP.test(rel)) out.push(rel);
  }
}

export async function computePrecache() {
  const files = [...APP_FILES];
  for (const d of DIRS) await walk(d, files);
  const h = createHash('sha256');
  for (const f of files) { h.update(f); h.update(await readFile(join(root, f))); }
  return { files, revision: h.digest('hex').slice(0, 12) };
}

export async function updatePrecache() {
  const { files, revision } = await computePrecache();
  const swPath = join(root, 'service-worker.js');
  const sw = await readFile(swPath, 'utf8');
  const block = `// <precache>\nconst REVISION = '${revision}';\nconst PRECACHE = [\n  './',\n${files
    .map((f) => `  '${f.split(sep).join('/')}',`).join('\n')}\n];\n// </precache>`;
  const next = sw.replace(/\/\/ <precache>[\s\S]*?\/\/ <\/precache>/, block);
  if (next !== sw) await writeFile(swPath, next);
  console.log(`precache: ${files.length + 1} entries, revision ${revision}`);
  return { files, revision };
}

if (process.argv[1] && relative(process.argv[1], fileURLToPath(import.meta.url)) === '') {
  await updatePrecache();
}
