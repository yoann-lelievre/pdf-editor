// Copies the runtime parts of the PDF libraries from node_modules into vendor/,
// then refreshes the service-worker precache list. If the vendored files changed,
// CACHE_VERSION in service-worker.js is incremented.
import { cp, rm, mkdir, readFile, writeFile, readdir } from 'node:fs/promises';
import { createHash } from 'node:crypto';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';
import { updatePrecache } from './precache.mjs';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
// Packages are read from node_modules directly (their "exports" maps hide package.json).
const pkgDir = (name) => join(root, 'node_modules', ...name.split('/'));
const pkgVersion = async (name) => JSON.parse(await readFile(join(pkgDir(name), 'package.json'), 'utf8')).version;
const vendor = join(root, 'vendor');

async function hashDir(dir) {
  const h = createHash('sha256');
  async function walk(d) {
    let entries;
    try { entries = await readdir(d, { withFileTypes: true }); } catch { return; }
    entries.sort((a, b) => a.name.localeCompare(b.name));
    for (const e of entries) {
      const p = join(d, e.name);
      if (e.isDirectory()) await walk(p);
      else { h.update(p.slice(d.length)); h.update(await readFile(p)); }
    }
  }
  await walk(dir);
  return h.digest('hex');
}

const before = await hashDir(vendor);
await rm(vendor, { recursive: true, force: true });

const pdfjs = pkgDir('pdfjs-dist');
const pdfjsOut = join(vendor, 'pdfjs');
await mkdir(pdfjsOut, { recursive: true });
for (const f of ['pdf.min.mjs', 'pdf.worker.min.mjs']) {
  await cp(join(pdfjs, 'legacy', 'build', f), join(pdfjsOut, f));
}
await cp(join(pdfjs, 'LICENSE'), join(pdfjsOut, 'LICENSE'));
await cp(join(pdfjs, 'cmaps'), join(pdfjsOut, 'cmaps'), { recursive: true });
await cp(join(pdfjs, 'standard_fonts'), join(pdfjsOut, 'standard_fonts'), { recursive: true });
await cp(join(pdfjs, 'iccs'), join(pdfjsOut, 'iccs'), { recursive: true });
// Image decoders (JPX, JBIG2) and colour management. QuickJS (PDF scripting) is not shipped.
await cp(join(pdfjs, 'wasm'), join(pdfjsOut, 'wasm'), {
  recursive: true,
  filter: (src) => !/quickjs/i.test(src),
});

const pdflib = pkgDir('@cantoo/pdf-lib');
const pdflibOut = join(vendor, 'pdf-lib');
await mkdir(pdflibOut, { recursive: true });
await cp(join(pdflib, 'dist', 'pdf-lib.esm.min.js'), join(pdflibOut, 'pdf-lib.esm.min.js'));
await cp(join(pdflib, 'LICENSE.md'), join(pdflibOut, 'LICENSE.md')).catch(() =>
  cp(join(pdflib, 'LICENSE'), join(pdflibOut, 'LICENSE')));

const versions = {
  'pdfjs-dist': await pkgVersion('pdfjs-dist'),
  '@cantoo/pdf-lib': await pkgVersion('@cantoo/pdf-lib'),
};
await writeFile(join(vendor, 'VERSIONS.json'), JSON.stringify(versions, null, 2) + '\n');

const after = await hashDir(vendor);
const swPath = join(root, 'service-worker.js');
let sw = await readFile(swPath, 'utf8');
if (before !== after) {
  sw = sw.replace(/const CACHE_VERSION = (\d+);/, (_, n) => `const CACHE_VERSION = ${Number(n) + 1};`);
  await writeFile(swPath, sw);
  console.log('vendor/ changed: CACHE_VERSION incremented');
} else {
  console.log('vendor/ unchanged');
}
await updatePrecache();
console.log('Vendored:', versions);
