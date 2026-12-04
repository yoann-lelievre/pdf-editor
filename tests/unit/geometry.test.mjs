// Checks visualToPdf against PDF.js' own viewport maths for every rotation and an offset crop box.
import { test } from 'node:test';
import assert from 'node:assert/strict';
import { getDocument } from 'pdfjs-dist/legacy/build/pdf.mjs';
import { PDFDocument, degrees } from '@cantoo/pdf-lib';
import { visualToPdf, normalizeRotation, unsupportedChars } from '../../geometry.js';

const boxes = [
  { x: 0, y: 0, width: 595, height: 842 },
  { x: 50, y: 100, width: 600, height: 700 },
  { x: -20, y: 35.5, width: 792, height: 612 },
];

async function viewportFor(box, rotation) {
  const doc = await PDFDocument.create();
  const page = doc.addPage([1000, 1000]);
  page.setMediaBox(-100, -100, 1200, 1200);
  page.setCropBox(box.x, box.y, box.width, box.height);
  page.setRotation(degrees(rotation));
  const task = getDocument({ data: await doc.save(), isEvalSupported: false });
  const vp = (await (await task.promise).getPage(1)).getViewport({ scale: 1 });
  await task.destroy();
  return vp;
}

test('visualToPdf matches PDF.js convertToPdfPoint', async () => {
  for (const box of boxes) {
    for (const rotation of [0, 90, 180, 270]) {
      const vp = await viewportFor(box, rotation);
      for (const [fx, fy] of [[0, 0], [1, 0], [0, 1], [1, 1], [0.3, 0.7]]) {
        const vx = fx * vp.width;
        const vy = fy * vp.height;
        const [ex, ey] = vp.convertToPdfPoint(vx, vy);
        const got = visualToPdf(vx, vy, rotation, box);
        assert.ok(Math.abs(got.x - ex) < 1e-6 && Math.abs(got.y - ey) < 1e-6,
          `rot ${rotation} box ${JSON.stringify(box)} (${vx},${vy}): got ${got.x},${got.y} expected ${ex},${ey}`);
      }
    }
  }
});

test('normalizeRotation', () => {
  assert.equal(normalizeRotation(-90), 270);
  assert.equal(normalizeRotation(450), 90);
  assert.equal(normalizeRotation(0), 0);
});

test('WinAnsi check accepts French/German accents and ß, rejects others', () => {
  assert.deepEqual(unsupportedChars('Été à Köln: Größe ç è ä ö ü ß É À Ç Ä Ö Ü € « » “ ” – —'), []);
  assert.deepEqual(unsupportedChars('Łódź ✓ 你'), ['Ł', 'ź', '✓', '你']); // ó is Latin-1, so accepted
  assert.deepEqual(unsupportedChars('Zeile 1\nZeile 2'), []); // line breaks are allowed
  assert.deepEqual(unsupportedChars('a\tb'), ['\t']);
});
