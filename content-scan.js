// Minimal PDF content-stream scanner: where each image XObject is painted (name + CTM).
// Pure functions, no DOM: unit-tested in Node. Used to move/resize/replace/delete images
// that already exist in a PDF page, without rewriting its content stream.

const IDENTITY = [1, 0, 0, 1, 0, 0];

/** m × n for PDF matrices [a b c d e f] (row-vector convention, as in the `cm` operator). */
export function multiply(m, n) {
  return [
    m[0] * n[0] + m[1] * n[2],
    m[0] * n[1] + m[1] * n[3],
    m[2] * n[0] + m[3] * n[2],
    m[2] * n[1] + m[3] * n[3],
    m[4] * n[0] + m[5] * n[2] + n[4],
    m[4] * n[1] + m[5] * n[3] + n[5],
  ];
}

const WS = new Set([0x00, 0x09, 0x0a, 0x0c, 0x0d, 0x20]);
const DELIM = new Set([...'()<>[]{}/%'].map((c) => c.charCodeAt(0)));
const latin1 = (bytes) => String.fromCharCode(...bytes);
const NUMBER = /^[+-]?(\d+\.?\d*|\.\d+)$/;

function decodeName(bytes) {
  return latin1(bytes).replace(/#([0-9a-fA-F]{2})/g, (_, h) => String.fromCharCode(parseInt(h, 16)));
}

/** Index just after the EI that ends an inline image whose BI starts at `i`. */
function skipInlineImage(s, i) {
  const n = s.length;
  let k = i;
  // Find the ID operator (preceded and followed by white space).
  while (k < n - 2 && !(WS.has(s[k]) && s[k + 1] === 0x49 && s[k + 2] === 0x44 && (k + 3 >= n || WS.has(s[k + 3])))) k++;
  k += 4;
  while (k < n - 1) {
    if (s[k] === 0x45 && s[k + 1] === 0x49 && WS.has(s[k - 1]) && (k + 2 >= n || WS.has(s[k + 2]))) return k + 2;
    k++;
  }
  return n;
}

/**
 * Scan a (decoded) content stream. Returns, for each XObject name painted with `Do`, how many
 * times it is painted and the CTM in force the first time.
 */
export function scanXObjectPlacements(s) {
  const n = s.length;
  const found = new Map();
  let ctm = IDENTITY;
  const stack = [];
  let operands = [];
  let i = 0;
  while (i < n) {
    const c = s[i];
    if (WS.has(c)) { i++; continue; }
    if (c === 0x25) { // % comment
      while (i < n && s[i] !== 0x0a && s[i] !== 0x0d) i++;
      continue;
    }
    if (c === 0x28) { // (literal string)
      let depth = 1;
      i++;
      while (i < n && depth) {
        if (s[i] === 0x5c) { i += 2; continue; }
        if (s[i] === 0x28) depth++;
        else if (s[i] === 0x29) depth--;
        i++;
      }
      operands.push(null);
      continue;
    }
    if (c === 0x3c) { // <hex> or <<
      if (s[i + 1] === 0x3c) { i += 2; continue; }
      while (i < n && s[i] !== 0x3e) i++;
      i++;
      operands.push(null);
      continue;
    }
    if (c === 0x3e) { i += s[i + 1] === 0x3e ? 2 : 1; continue; }
    if (c === 0x5b || c === 0x5d || c === 0x7b || c === 0x7d) { i++; operands.push(null); continue; }
    if (c === 0x2f) { // /Name
      let j = i + 1;
      while (j < n && !WS.has(s[j]) && !DELIM.has(s[j])) j++;
      operands.push({ name: decodeName(s.subarray(i + 1, j)) });
      i = j;
      continue;
    }
    let j = i;
    while (j < n && !WS.has(s[j]) && !DELIM.has(s[j])) j++;
    if (j === i) { i++; continue; }
    const token = latin1(s.subarray(i, j));
    i = j;
    if (NUMBER.test(token)) { operands.push(Number(token)); continue; }
    if (token === 'true' || token === 'false' || token === 'null') { operands.push(null); continue; }
    if (token === 'q') stack.push(ctm);
    else if (token === 'Q') ctm = stack.pop() || IDENTITY;
    else if (token === 'cm') {
      const m = operands.slice(-6);
      if (m.length === 6 && m.every((x) => typeof x === 'number')) ctm = multiply(m, ctm);
    } else if (token === 'Do') {
      const name = operands[operands.length - 1]?.name;
      if (name) {
        const entry = found.get(name);
        if (entry) entry.count++;
        else found.set(name, { name, count: 1, ctm });
      }
    } else if (token === 'BI') {
      i = skipInlineImage(s, i - 2);
    }
    operands = [];
  }
  return [...found.values()];
}

/** Bounding box (user space) of the unit square under `ctm`; `aligned` when not skewed/rotated off-axis. */
export function placementBox(ctm) {
  const pts = [[0, 0], [1, 0], [0, 1], [1, 1]].map(([u, v]) => [ctm[0] * u + ctm[2] * v + ctm[4], ctm[1] * u + ctm[3] * v + ctm[5]]);
  const xs = pts.map((p) => p[0]);
  const ys = pts.map((p) => p[1]);
  const eps = 1e-6 * (Math.abs(ctm[0]) + Math.abs(ctm[1]) + Math.abs(ctm[2]) + Math.abs(ctm[3]));
  const aligned = (Math.abs(ctm[1]) <= eps && Math.abs(ctm[2]) <= eps) || (Math.abs(ctm[0]) <= eps && Math.abs(ctm[3]) <= eps);
  return { x0: Math.min(...xs), y0: Math.min(...ys), x1: Math.max(...xs), y1: Math.max(...ys), aligned };
}

/** CTM that paints the same image into `to` instead of `from` (both user-space boxes). */
export function movedMatrix(ctm, from, to) {
  const sx = (to.x1 - to.x0) / (from.x1 - from.x0);
  const sy = (to.y1 - to.y0) / (from.y1 - from.y0);
  const t = [sx, 0, 0, sy, to.x0 - from.x0 * sx, to.y0 - from.y0 * sy];
  return multiply(ctm, t);
}
