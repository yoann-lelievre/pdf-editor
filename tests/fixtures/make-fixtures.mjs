// Generates test PDFs (sizes, rotations, crop boxes) and a PNG signature into tests/fixtures/generated/.
import { PDFDocument, PDFName, StandardFonts, degrees, rgb } from '@cantoo/pdf-lib';
import { mkdir, writeFile } from 'node:fs/promises';
import { deflateSync } from 'node:zlib';
import { join, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

export const OUT = join(dirname(fileURLToPath(import.meta.url)), 'generated');

/** Pages of multi.pdf: visual size = after rotation, relative to the crop box. */
export const MULTI = [
  { label: 'P1', media: [0, 0, 595, 842], rotate: 0, visual: { w: 595, h: 842 } },
  { label: 'P2', media: [0, 0, 595, 842], rotate: 90, visual: { w: 842, h: 595 } },
  { label: 'P3', media: [0, 0, 792, 612], rotate: 180, visual: { w: 792, h: 612 } },
  { label: 'P4', media: [0, 0, 700, 900], crop: [50, 100, 650, 800], rotate: 270, visual: { w: 700, h: 600 } },
];

async function labelled(pages, font) {
  const doc = await PDFDocument.create();
  const f = await doc.embedFont(StandardFonts.HelveticaBold);
  for (const spec of pages) {
    const p = doc.addPage([spec.media[2] - spec.media[0], spec.media[3] - spec.media[1]]);
    p.setMediaBox(...spec.media.slice(0, 2), spec.media[2] - spec.media[0], spec.media[3] - spec.media[1]);
    const box = spec.crop || spec.media;
    if (spec.crop) p.setCropBox(box[0], box[1], box[2] - box[0], box[3] - box[1]);
    p.drawRectangle({ x: box[0] + 10, y: box[1] + 10, width: box[2] - box[0] - 20, height: box[3] - box[1] - 20,
      borderColor: rgb(0.2, 0.4, 0.8), borderWidth: 3 });
    p.drawText(spec.label, { x: box[0] + 40, y: box[1] + 40, size: 48, font: f, color: rgb(0.1, 0.1, 0.1) });
    if (spec.rotate) p.setRotation(degrees(spec.rotate));
  }
  return doc.save();
}

function png(width, height, pixel) {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc = (buf) => { let c = 0xffffffff; for (const b of buf) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8); return (c ^ 0xffffffff) >>> 0; };
  const chunk = (type, data) => {
    const len = Buffer.alloc(4); len.writeUInt32BE(data.length);
    const td = Buffer.concat([Buffer.from(type), data]);
    const c = Buffer.alloc(4); c.writeUInt32BE(crc(td));
    return Buffer.concat([len, td, c]);
  };
  const raw = Buffer.alloc((width * 4 + 1) * height);
  for (let y = 0; y < height; y++) {
    raw[y * (width * 4 + 1)] = 0;
    for (let x = 0; x < width; x++) raw.set(pixel(x, y), y * (width * 4 + 1) + 1 + x * 4);
  }
  const ihdr = Buffer.alloc(13);
  ihdr.writeUInt32BE(width, 0); ihdr.writeUInt32BE(height, 4); ihdr[8] = 8; ihdr[9] = 6;
  return Buffer.concat([Buffer.from([137, 80, 78, 71, 13, 10, 26, 10]), chunk('IHDR', ihdr),
    chunk('IDAT', deflateSync(raw)), chunk('IEND', Buffer.alloc(0))]);
}

/** AcroForm on two pages: every field kind the app supports, plus read-only and maxLen. */
async function formPdf({ xfa = false } = {}) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const p1 = doc.addPage([595, 842]);
  const p2 = doc.addPage([595, 842]);
  p1.drawText('FORM P1', { x: 40, y: 800, size: 18, font });
  p2.drawText('FORM P2', { x: 40, y: 800, size: 18, font });
  const form = doc.getForm();
  const name = form.createTextField('name');
  name.setMaxLength(10);
  name.addToPage(p1, { x: 60, y: 700, width: 220, height: 24 });
  const notes = form.createTextField('notes');
  notes.enableMultiline();
  notes.addToPage(p1, { x: 60, y: 560, width: 300, height: 100 });
  const ref = form.createTextField('ref');
  ref.setText('R-42');
  ref.enableReadOnly();
  ref.addToPage(p1, { x: 320, y: 700, width: 120, height: 24 });
  form.createCheckBox('agree').addToPage(p1, { x: 60, y: 500, width: 20, height: 20 });
  const choice = form.createRadioGroup('choice');
  ['a', 'b', 'c'].forEach((v, i) => choice.addOptionToPage(v, p1, { x: 60 + i * 60, y: 440, width: 20, height: 20 }));
  const country = form.createDropdown('country');
  country.setOptions(['France', 'Deutschland', 'Other']);
  country.addToPage(p1, { x: 60, y: 380, width: 200, height: 24 });
  form.createTextField('page2').addToPage(p2, { x: 60, y: 700, width: 220, height: 24 });
  form.updateFieldAppearances();
  if (xfa) {
    const stream = doc.context.stream('<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"></xdp:xdp>');
    form.acroForm.dict.set(PDFName.of('XFA'), doc.context.register(stream));
  }
  return doc.save({ updateFieldAppearances: false }); // saving with appearances would drop the XFA
}

/** XFA only (Adobe LiveCycle): no AcroForm field to fill. */
async function pureXfaPdf() {
  const doc = await PDFDocument.create();
  doc.addPage([595, 842]);
  const stream = doc.context.register(doc.context.stream('<xdp:xdp xmlns:xdp="http://ns.adobe.com/xdp/"></xdp:xdp>'));
  doc.catalog.set(PDFName.of('AcroForm'), doc.context.obj({ Fields: [], XFA: stream }));
  return doc.save();
}

/** Images placed in the page content: editable logo, repeated stamp, rotated page, full-page scan. */
export const IMAGES = {
  logo: { x: 100, y: 600, w: 200, h: 100 }, // PDF user space, page 1
  stamp: [{ x: 100, y: 300 }, { x: 350, y: 300 }], // same XObject twice: not editable
  rotated: { x: 100, y: 100, w: 150, h: 100 }, // page 2, /Rotate 90
};
async function imagesPdf() {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  const logo = await doc.embedPng(png(40, 20, () => [220, 30, 30, 255]));
  const stamp = await doc.embedPng(png(10, 10, () => [30, 30, 220, 255]));
  const scan = await doc.embedPng(png(50, 70, () => [200, 200, 200, 255]));
  const p1 = doc.addPage([595, 842]);
  p1.drawText('IMAGES P1', { x: 60, y: 800, size: 18, font });
  p1.drawImage(logo, { x: IMAGES.logo.x, y: IMAGES.logo.y, width: IMAGES.logo.w, height: IMAGES.logo.h });
  for (const at of IMAGES.stamp) p1.drawImage(stamp, { ...at, width: 80, height: 80 });
  const p2 = doc.addPage([595, 842]);
  p2.drawText('IMAGES P2', { x: 60, y: 800, size: 18, font });
  p2.drawImage(logo, { x: IMAGES.rotated.x, y: IMAGES.rotated.y, width: IMAGES.rotated.w, height: IMAGES.rotated.h });
  p2.setRotation(degrees(90));
  const p3 = doc.addPage([595, 842]);
  p3.drawImage(scan, { x: 0, y: 0, width: 595, height: 842 });
  return doc.save();
}

export const PROTECTED_PASSWORD = 'Geheim-ß1';

/** Encrypted with @cantoo/pdf-lib (AES-256 by default). */
async function protectedPdf(options) {
  const doc = await PDFDocument.create();
  const font = await doc.embedFont(StandardFonts.Helvetica);
  doc.addPage([595, 842]).drawText('SECRET P1', { x: 60, y: 760, size: 24, font });
  doc.addPage([595, 842]).drawText('SECRET P2', { x: 60, y: 760, size: 24, font });
  doc.encrypt(options);
  return doc.save();
}

export async function makeFixtures() {
  await mkdir(OUT, { recursive: true });
  await writeFile(join(OUT, 'multi.pdf'), await labelled(MULTI));
  await writeFile(join(OUT, 'merge.pdf'), await labelled([
    { label: 'M1', media: [0, 0, 420, 595], rotate: 0 },
    { label: 'M2', media: [0, 0, 420, 595], rotate: 0 },
  ]));
  await writeFile(join(OUT, 'big.pdf'), await labelled(
    Array.from({ length: 80 }, (_, i) => ({ label: `B${i + 1}`, media: [0, 0, 595, 842], rotate: 0 }))));
  // Signature-like PNG: transparent background, dark wave.
  await writeFile(join(OUT, 'signature.png'), png(300, 100, (x, y) => {
    const wave = 50 + 30 * Math.sin(x / 18);
    return Math.abs(y - wave) < 4 ? [20, 20, 120, 255] : [0, 0, 0, 0];
  }));
  await writeFile(join(OUT, 'not-a-pdf.pdf'), 'hello, I am not a PDF');
  await writeFile(join(OUT, 'form.pdf'), await formPdf());
  await writeFile(join(OUT, 'images.pdf'), await imagesPdf());
  await writeFile(join(OUT, 'protected.pdf'), await protectedPdf({ userPassword: PROTECTED_PASSWORD, ownerPassword: PROTECTED_PASSWORD }));
  await writeFile(join(OUT, 'owner-only.pdf'), await protectedPdf({ userPassword: '', ownerPassword: 'owner-secret', permissions: { modifying: false } }));
  await writeFile(join(OUT, 'xfa-hybrid.pdf'), await formPdf({ xfa: true }));
  await writeFile(join(OUT, 'xfa-pure.pdf'), await pureXfaPdf());
}

if (process.argv[1] === fileURLToPath(import.meta.url)) await makeFixtures();
