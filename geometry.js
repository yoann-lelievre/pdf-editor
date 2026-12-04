// Pure helpers (no DOM), unit-tested in Node.

/**
 * Convert a point from "visual" space to PDF user space.
 * Visual space: PDF points, origin at the top-left of the displayed page, i.e. the crop box
 * after applying /Rotate (y grows downwards). PDF user space: origin bottom-left, y up,
 * unrotated, absolute (includes the crop box offset).
 * @param {number} vx
 * @param {number} vy
 * @param {0|90|180|270} rotation  page /Rotate, normalised
 * @param {{x:number,y:number,width:number,height:number}} box  crop box in user space (unrotated)
 */
export function visualToPdf(vx, vy, rotation, box) {
  const { x: cx, y: cy, width: W, height: H } = box;
  let ux;
  let uy;
  switch (rotation) {
    case 90: ux = vy; uy = vx; break;
    case 180: ux = W - vx; uy = vy; break;
    case 270: ux = W - vy; uy = H - vx; break;
    default: ux = vx; uy = H - vy;
  }
  return { x: cx + ux, y: cy + uy };
}

export const normalizeRotation = (angle) => ((Math.round(angle / 90) * 90) % 360 + 360) % 360;

// Characters the standard Helvetica font (WinAnsiEncoding) can encode:
// printable ASCII, Latin-1 (é è à ç ä ö ü ß …) and the CP1252 extras.
const WIN_ANSI_EXTRA = '€‚ƒ„…†‡ˆ‰Š‹ŒŽ‘’“”•–—˜™š›œžŸ';
export function unsupportedChars(text = '') {
  const bad = new Set();
  for (const ch of text) {
    if (ch === '\n') continue; // line breaks split the text into lines, never drawn as glyphs
    const c = ch.codePointAt(0);
    const ok = (c >= 0x20 && c <= 0x7e) || (c >= 0xa0 && c <= 0xff) || WIN_ANSI_EXTRA.includes(ch);
    if (!ok) bad.add(ch);
  }
  return [...bad];
}
