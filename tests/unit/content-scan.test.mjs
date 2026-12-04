import { test } from 'node:test';
import assert from 'node:assert/strict';
import { scanXObjectPlacements, placementBox, movedMatrix, multiply } from '../../content-scan.js';

const enc = (s) => new Uint8Array([...s].map((c) => c.charCodeAt(0)));

test('finds image placements with their CTM through q/Q and nested cm', () => {
  const content = enc(`% comment Do
    q 1 0 0 1 50 60 cm q 200 0 0 100 0 0 cm /Im1 Do Q Q
    BT /F1 12 Tf (text with ) Do \\) inside) Tj ET
    q 0 1 -1 0 300 100 cm 80 0 0 40 0 0 cm /Im#202 Do Q
    BI /W 2 /H 1 /CS /G /BPC 8 ID \x00\xffEI EI Q Q
    q 10 0 0 10 5 5 cm /Logo Do Q q 10 0 0 10 50 5 cm /Logo Do Q
    [(a) 1 (b)] TJ <414243> Tj << /MCID 3 >> BDC EMC true pop`);
  const found = scanXObjectPlacements(content);
  const byName = Object.fromEntries(found.map((f) => [f.name, f]));
  assert.deepEqual(byName.Im1.ctm, [200, 0, 0, 100, 50, 60]);
  assert.equal(byName.Im1.count, 1);
  assert.deepEqual(byName['Im 2'].ctm, multiply([80, 0, 0, 40, 0, 0], [0, 1, -1, 0, 300, 100]));
  assert.equal(byName.Logo.count, 2);
  assert.equal(found.length, 3, 'string and inline image contents are skipped');
});

test('placement box and moved matrix', () => {
  const box = placementBox([200, 0, 0, 100, 50, 60]);
  assert.deepEqual(box, { x0: 50, y0: 60, x1: 250, y1: 160, aligned: true });
  assert.equal(placementBox([1, 0.5, 0, 1, 0, 0]).aligned, false);
  const rotated = multiply([80, 0, 0, 40, 0, 0], [0, 1, -1, 0, 300, 100]);
  const from = placementBox(rotated);
  assert.equal(from.aligned, true);
  const to = { x0: 10, y0: 20, x1: 10 + (from.x1 - from.x0) * 2, y1: 20 + (from.y1 - from.y0) * 2 };
  const moved = placementBox(movedMatrix(rotated, from, to));
  for (const k of ['x0', 'y0', 'x1', 'y1']) assert.ok(Math.abs(moved[k] - to[k]) < 1e-9, k);
});
