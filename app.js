// PDF editor — runs fully in the browser. No network access besides the app's own static files.
import * as pdfjsLib from './vendor/pdfjs/pdf.min.mjs';
import {
  PDFDocument, StandardFonts, degrees, rgb, PDFName, PDFDict, PDFArray, PDFString, PDFHexString, PDFObjectCopier,
  PDFTextField, PDFCheckBox, PDFRadioGroup, PDFDropdown, PDFOptionList, PDFRawStream, PDFStream,
  decodePDFRawStream, concatTransformationMatrix, drawObject, pushGraphicsState, popGraphicsState,
} from './vendor/pdf-lib/pdf-lib.esm.min.js';
import { visualToPdf, normalizeRotation, unsupportedChars } from './geometry.js';
import { scanXObjectPlacements, placementBox, movedMatrix } from './content-scan.js';
import { t, detectLanguage, setLanguage, getLanguage, formatDate, applyTranslations } from './i18n.js';

const abs = (p) => new URL(p, document.baseURI).href;
pdfjsLib.GlobalWorkerOptions.workerSrc = abs('vendor/pdfjs/pdf.worker.min.mjs');

const PDFJS_OPTIONS = {
  isEvalSupported: false,
  enableXfa: false,
  cMapUrl: abs('vendor/pdfjs/cmaps/'),
  cMapPacked: true,
  standardFontDataUrl: abs('vendor/pdfjs/standard_fonts/'),
  wasmUrl: abs('vendor/pdfjs/wasm/'),
  iccUrl: abs('vendor/pdfjs/iccs/'),
  stopAtErrors: false,
};

const MAX_CANVAS_PIXELS = 4096 * 4096; // stays under the iOS Safari canvas limit
const THUMB_CSS_WIDTH = 96;
const MIN_FONT = 6;
const MAX_FONT = 96;
const DEFAULT_FONT = 14;

// ---------------------------------------------------------------------------
// State
// ---------------------------------------------------------------------------
/**
 * sources: id -> { id, name, bytes (private copy, never written), pdf (pdf.js proxy) }
 * pages:   ordered list -> { id, srcId, srcIndex, size: {w,h} | null (visual pt), annots: [] }
 * annot:   { id, type: 'text'|'date'|'image', x, y (visual pt from top-left of the crop box),
 *            fontSize, text } | { id, type:'image', x, y, w, h, imageId }
 * images:  id -> { bytes (PNG), width, height, url }
 */
const state = {
  sources: new Map(),
  pages: [],
  current: 0,
  baseName: 'document',
  images: new Map(),
  selected: null,
  dirty: false,
  zoom: { mode: 'page' }, // kept across pages, modes and language changes
  mode: 'read', // 'read' (document only, navigation + zoom) or 'edit' (editing tools)
};
let seq = 0;
const uid = (p) => `${p}${++seq}`;
let baselineRatio = 0.8; // measured at startup for the actual sans-serif font

const $ = (id) => document.getElementById(id);
const el = {};
for (const id of ['empty', 'editor', 'thumbs', 'page', 'page-canvas', 'annot-layer', 'stage', 'page-indicator',
  'btn-open', 'btn-add', 'btn-save', 'btn-mode', 'btn-open-empty', 'file-open', 'file-add', 'lang-select',
  'page-scroll', 'page-scroll-thumb', 'btn-text', 'btn-date', 'btn-sign', 'btn-delete-page', 'btn-move-left', 'btn-move-right',
  'toolbar', 'formatbar', 'fmt-text', 'btn-bold', 'btn-italic', 'btn-color', 'color-menu', 'color-swatch',
  'btn-align', 'align-menu', 'align-icon', 'stage-inner', 'size-value', 'btn-size-down', 'btn-size-up', 'btn-annot-delete',
  'btn-annot-done', 'btn-annot-replace', 'file-image', 'image-layer', 'dlg-password', 'password-message', 'password-input', 'password-show', 'password-error',
  'save-protect-on', 'save-protect-fields', 'save-pw', 'save-pw2', 'save-pw-show', 'save-pw-error', 'save-form', 'form-layer', 'dlg-save', 'save-form-options', 'save-form-flatten', 'ctxbar', 'btn-annot-edit', 'btn-format-done', 'dlg-confirm', 'confirm-title', 'confirm-message', 'confirm-ok', 'confirm-cancel', 'busy',
  'busy-text', 'toast', 'drop-overlay', 'dlg-sign', 'tab-draw', 'tab-import', 'panel-draw', 'panel-import',
  'sign-pad', 'btn-sign-clear', 'btn-sign-pick', 'file-sign', 'sign-import-preview', 'sign-remember', 'saved-sign',
  'saved-sign-img', 'btn-sign-use-saved', 'btn-sign-forget', 'btn-sign-cancel', 'btn-sign-apply',
  'btn-thumbs', 'btn-tools-collapse', 'btn-tools-expand', 'btn-fullscreen', 'btn-exit-fullscreen',
  'btn-zoom', 'zoom-menu', 'btn-zoom-in', 'btn-zoom-out', 'btn-zoom-width', 'btn-zoom-page', 'zoom-value']) {
  el[id.replace(/-([a-z])/g, (_, c) => c.toUpperCase())] = $(id);
}

// ---------------------------------------------------------------------------
// UI helpers: toast, busy overlay, confirm dialog
// ---------------------------------------------------------------------------
let toastTimer;
function toast(message, { error = false, action, onAction, duration = 4000 } = {}) {
  clearTimeout(toastTimer);
  el.toast.replaceChildren();
  el.toast.classList.toggle('error', error);
  el.toast.setAttribute('role', error ? 'alert' : 'status');
  const span = document.createElement('span');
  span.textContent = message;
  el.toast.append(span);
  if (action) {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'btn';
    b.textContent = action;
    b.addEventListener('click', () => { el.toast.hidden = true; onAction?.(); });
    el.toast.append(b);
  }
  el.toast.hidden = false;
  if (duration) toastTimer = setTimeout(() => { el.toast.hidden = true; }, duration);
}
const showError = (key, vars) => toast(t(key, vars), { error: true, duration: 6000 });

function busy(key) {
  el.busy.hidden = !key;
  el.busyText.textContent = key ? t(key) : '';
}

function confirmDialog({ title, message, ok, cancel = t('common.cancel'), danger = false }) {
  return new Promise((resolve) => {
    el.confirmTitle.textContent = title;
    el.confirmMessage.textContent = message;
    el.confirmOk.textContent = ok;
    el.confirmCancel.textContent = cancel;
    el.confirmOk.classList.toggle('danger', danger);
    const onClose = () => {
      el.dlgConfirm.removeEventListener('close', onClose);
      resolve(el.dlgConfirm.returnValue === 'ok');
    };
    el.dlgConfirm.returnValue = '';
    el.dlgConfirm.addEventListener('close', onClose);
    el.dlgConfirm.showModal();
  });
}

// ---------------------------------------------------------------------------
// Loading PDFs
// ---------------------------------------------------------------------------
async function readFileBytes(file) {
  return new Uint8Array(await file.arrayBuffer());
}

function isPdf(bytes) {
  // "%PDF-" may be preceded by junk; PDF readers accept it within the first 1 KiB.
  const head = new TextDecoder('latin1').decode(bytes.subarray(0, 1024));
  return head.includes('%PDF-');
}

/**
 * Open with pdf.js; for a protected file, ask for the password (again if wrong) in our dialog.
 * The password is returned to the caller only to decrypt once; it is never stored nor logged.
 */
async function openWithPassword(name, bytes) {
  let password = null;
  let cancelled = false;
  // pdf.js transfers the buffer to its worker: give it a copy, keep ours intact.
  const task = pdfjsLib.getDocument({ ...PDFJS_OPTIONS, data: bytes.slice() });
  task.onPassword = (update, reason) => {
    busy(null);
    passwordDialog(name, reason === pdfjsLib.PasswordResponses.INCORRECT_PASSWORD).then((pw) => {
      if (pw === null) {
        cancelled = true;
        task.destroy();
        return;
      }
      busy('busy.opening');
      password = pw;
      update(pw);
    });
  };
  try {
    const pdf = await task.promise;
    return { pdf, task, password };
  } catch (err) {
    task.destroy();
    if (cancelled) throw new AppError('error.passwordCancelled', { name });
    throw new AppError('error.openFailed', { name }, err);
  }
}

function passwordDialog(name, wrong) {
  return new Promise((resolve) => {
    const d = el.dlgPassword;
    el.passwordMessage.textContent = t('password.message', { name });
    el.passwordError.hidden = !wrong;
    el.passwordInput.value = '';
    el.passwordInput.type = 'password';
    el.passwordShow.checked = false;
    el.passwordInput.setAttribute('aria-invalid', String(wrong));
    const onClose = () => {
      d.removeEventListener('close', onClose);
      const value = el.passwordInput.value;
      el.passwordInput.value = '';
      resolve(d.returnValue === 'ok' ? value : null);
    };
    d.returnValue = '';
    d.addEventListener('close', onClose);
    d.showModal();
    el.passwordInput.focus();
  });
}

async function loadSource(file) {
  const original = await readFileBytes(file);
  if (!isPdf(original)) throw new AppError('error.notPdf', { name: file.name });
  let bytes = original;
  let { pdf, task, password } = await openWithPassword(file.name, original);
  // Encrypted (user or owner password): keep a decrypted copy in memory for the export, and
  // reopen pdf.js on it so the password is not kept anywhere. The file itself is never written.
  const encrypted = password !== null || (await pdf.getPermissions().catch(() => null)) !== null;
  if (encrypted) {
    try {
      const doc = await PDFDocument.load(original, { password: password ?? '', updateMetadata: false });
      bytes = await doc.save({ updateFieldAppearances: false });
    } catch (err) {
      task.destroy();
      throw new AppError('error.decryptFailed', { name: file.name }, err);
    } finally {
      password = null;
    }
    task.destroy();
    ({ pdf, task } = await openWithPassword(file.name, bytes));
  }
  const src = { id: uid('s'), name: file.name, bytes, pdf, task, form: await readFormInfo(pdf), values: new Map() };
  state.sources.set(src.id, src);
  const pages = [];
  for (let i = 0; i < pdf.numPages; i++) {
    pages.push({ id: uid('p'), srcId: src.id, srcIndex: i, size: null, annots: [] });
  }
  // Size of the first page is needed right away for placeholders.
  pages[0].size = await pageSize(pages[0]);
  return pages;
}

class AppError extends Error {
  constructor(key, vars, cause) {
    super(key);
    this.key = key;
    this.vars = vars;
    this.cause = cause;
  }
}

function reportError(err) {
  if (err instanceof AppError) {
    // Expected, user-facing problem (bad file, …): explained in the toast.
    console.warn(err.key, err.cause || '');
    showError(err.key, err.vars);
  } else {
    console.error(err);
    showError('error.unexpected');
  }
}

async function pageSize(page) {
  if (page.size) return page.size;
  const src = state.sources.get(page.srcId);
  const p = await src.pdf.getPage(page.srcIndex + 1);
  const vp = p.getViewport({ scale: 1 });
  page.size = { w: vp.width, h: vp.height };
  return page.size;
}

async function openFiles(files, { append }) {
  const list = [...files].filter(Boolean);
  if (!list.length) return;
  if (!append && state.pages.length && state.dirty) {
    const ok = await confirmDialog({
      title: t('confirm.replace.title'),
      message: t('confirm.replace.message'),
      ok: t('confirm.replace.ok'),
      danger: true,
    });
    if (!ok) return;
  }
  busy('busy.opening');
  try {
    const newPages = [];
    const loadedSources = [];
    for (const file of list) {
      const before = new Set(state.sources.keys());
      try {
        newPages.push(...(await loadSource(file)));
        for (const k of state.sources.keys()) if (!before.has(k)) loadedSources.push(k);
      } catch (err) {
        reportError(err);
      }
    }
    if (!newPages.length) return;
    if (!append) {
      // Drop previous document (keeping sources that were just loaded).
      for (const [id, src] of state.sources) {
        if (!loadedSources.includes(id)) { src.task.destroy(); state.sources.delete(id); }
      }
      state.images.clear();
      state.pages = newPages;
      state.current = 0;
      state.baseName = list[0].name.replace(/\.pdf$/i, '') || 'document';
      state.dirty = false;
      setMode('read'); // a freshly opened document starts in reading mode
    } else {
      const firstNew = state.pages.length;
      state.pages.push(...newPages);
      state.current = firstNew;
      state.dirty = true;
      toast(t('toast.added', { count: newPages.length }));
    }
    select(null);
    showEditor();
    rebuildThumbs();
    await renderCurrent();
    prefetchSizes(newPages);
    noticeForms(loadedSources);
  } finally {
    busy(null);
  }
}

/**
 * Read every page size in the background so thumbnail placeholders get their final
 * aspect ratio early: the strip no longer shifts under the finger while reordering.
 */
async function prefetchSizes(pages) {
  for (let i = 0; i < pages.length; i++) {
    const page = pages[i];
    if (page.size || !state.sources.has(page.srcId)) continue;
    try {
      await pageSize(page);
    } catch {
      continue; // source closed meanwhile
    }
    const li = thumbEls.get(page.id);
    if (li) updateThumbAspect(li, page);
    if (i % 20 === 19) await new Promise((r) => setTimeout(r, 0)); // keep the UI responsive
  }
}

function showEditor() {
  const has = state.pages.length > 0;
  el.empty.hidden = has;
  el.editor.hidden = !has;
  el.btnAdd.disabled = !has;
  el.btnSave.disabled = !has;
  el.btnMode.disabled = !has;
}

// ---------------------------------------------------------------------------
// Reading / editing modes. Switching only toggles UI: document, page and zoom are untouched.
// ---------------------------------------------------------------------------
function setMode(mode) {
  if (mode !== 'edit') mode = 'read';
  if (mode === 'read') select(null);
  state.mode = mode;
  document.body.dataset.mode = mode;
  el.btnMode.setAttribute('aria-pressed', String(mode === 'edit'));
  el.btnMode.setAttribute('aria-label', t(mode === 'edit' ? 'mode.read.aria' : 'mode.edit.aria'));
  for (const node of el.annotLayer.children) node.tabIndex = mode === 'edit' ? 0 : -1;
  el.formLayer.inert = mode !== 'edit';
  document.dispatchEvent(new CustomEvent('modechange', { detail: { mode } }));
  refreshImageHints();
}
const isEditing = () => state.mode === 'edit';

// ---------------------------------------------------------------------------
// Thumbnails: rendered lazily, released when far off-screen
// ---------------------------------------------------------------------------
const thumbEls = new Map(); // pageId -> li
const thumbRenders = new Map(); // pageId -> { task, cancelled }
let renderQueue = Promise.resolve();
let visibleObserver;
let releaseObserver;

function setupObservers() {
  const root = el.thumbs.parentElement;
  visibleObserver = new IntersectionObserver((entries) => {
    for (const e of entries) if (e.isIntersecting) queueThumb(e.target.dataset.pageId);
  }, { root, rootMargin: '200px' });
  releaseObserver = new IntersectionObserver((entries) => {
    for (const e of entries) if (!e.isIntersecting) releaseThumb(e.target.dataset.pageId);
  }, { root, rootMargin: '1500px' });
}

function thumbLabel(index) {
  return t('thumb.aria', { n: index + 1, total: state.pages.length });
}

function makeThumb(page) {
  const li = document.createElement('li');
  li.className = 'thumb';
  li.dataset.pageId = page.id;
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'thumb-btn';
  const frame = document.createElement('span');
  frame.className = 'thumb-frame';
  const num = document.createElement('span');
  num.className = 'thumb-num';
  num.setAttribute('aria-hidden', 'true');
  btn.append(frame, num);
  li.append(btn);
  btn.addEventListener('click', () => {
    if (dragJustEnded) return;
    goTo(state.pages.findIndex((p) => p.id === page.id));
  });
  li.addEventListener('pointerdown', onThumbPointerDown);
  visibleObserver.observe(li);
  releaseObserver.observe(li);
  return li;
}

function updateThumbAspect(li, page) {
  const size = page.size || state.pages[0]?.size || { w: 595, h: 842 };
  li.querySelector('.thumb-frame').style.aspectRatio = `${size.w} / ${size.h}`;
}

function rebuildThumbs() {
  const keep = new Set(state.pages.map((p) => p.id));
  for (const [id, li] of thumbEls) {
    if (!keep.has(id)) {
      releaseThumb(id);
      visibleObserver.unobserve(li);
      releaseObserver.unobserve(li);
      li.remove();
      thumbEls.delete(id);
    }
  }
  const frag = document.createDocumentFragment();
  state.pages.forEach((page, i) => {
    let li = thumbEls.get(page.id);
    if (!li) { li = makeThumb(page); thumbEls.set(page.id, li); }
    updateThumbAspect(li, page);
    li.querySelector('.thumb-num').textContent = String(i + 1);
    const btn = li.querySelector('.thumb-btn');
    btn.setAttribute('aria-label', thumbLabel(i));
    const cur = i === state.current;
    li.classList.toggle('current', cur);
    if (cur) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
    frag.append(li);
  });
  el.thumbs.append(frag); // moves existing nodes, keeping their canvases
}

function queueThumb(pageId) {
  const li = thumbEls.get(pageId);
  if (!li || li.querySelector('canvas') || thumbRenders.has(pageId)) return;
  const job = { cancelled: false, task: null };
  thumbRenders.set(pageId, job);
  renderQueue = renderQueue.then(() => renderThumb(pageId, job)).catch(() => {});
}

async function renderThumb(pageId, job) {
  if (job.cancelled) return;
  const page = state.pages.find((p) => p.id === pageId);
  const li = thumbEls.get(pageId);
  if (!page || !li) { thumbRenders.delete(pageId); return; }
  try {
    const p = await displayPage(page);
    const base = p.getViewport({ scale: 1 });
    if (!page.size) { page.size = { w: base.width, h: base.height }; updateThumbAspect(li, page); }
    const dpr = Math.min(window.devicePixelRatio || 1, 2);
    const scale = (THUMB_CSS_WIDTH * dpr) / base.width;
    const vp = p.getViewport({ scale });
    const canvas = document.createElement('canvas');
    canvas.width = Math.ceil(vp.width);
    canvas.height = Math.ceil(vp.height);
    if (job.cancelled) return;
    job.task = p.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: vp });
    await job.task.promise;
    if (job.cancelled) { canvas.width = canvas.height = 0; return; }
    li.querySelector('.thumb-frame').replaceChildren(canvas);
    p.cleanup();
  } catch (err) {
    if (err?.name !== 'RenderingCancelledException') console.warn(err);
  } finally {
    if (thumbRenders.get(pageId) === job) thumbRenders.delete(pageId);
  }
}

function releaseThumb(pageId) {
  const job = thumbRenders.get(pageId);
  if (job) { job.cancelled = true; job.task?.cancel(); thumbRenders.delete(pageId); }
  const li = thumbEls.get(pageId);
  const canvas = li?.querySelector('canvas');
  if (canvas) { canvas.width = canvas.height = 0; canvas.remove(); }
}

// ---------------------------------------------------------------------------
// Thumbnail drag & drop reordering (Pointer Events: long-press for touch, move threshold for mouse)
// ---------------------------------------------------------------------------
let drag = null;
let dragJustEnded = false;
const LONG_PRESS_MS = 350;
const MOVE_TOLERANCE = 8;

function onThumbPointerDown(e) {
  if (e.button !== 0 || drag || !isEditing()) return; // reordering is an editing action
  const li = e.currentTarget;
  drag = {
    li, pointerId: e.pointerId, type: e.pointerType, startX: e.clientX, startY: e.clientY,
    x: e.clientX, y: e.clientY, active: false, timer: null, ghost: null, target: -1,
  };
  if (e.pointerType !== 'mouse') {
    drag.timer = setTimeout(() => startDrag(), LONG_PRESS_MS);
  }
  window.addEventListener('pointermove', onDragMove, { passive: false });
  window.addEventListener('pointerup', onDragEnd);
  window.addEventListener('pointercancel', onDragCancel);
}

// Blocks native scrolling once a touch drag is active (touchmove is cancelable before panning starts).
window.addEventListener('touchmove', (e) => { if (drag?.active) e.preventDefault(); }, { passive: false });
// Prevent the context menu / callout that a long-press opens on mobile.
document.addEventListener('contextmenu', (e) => { if (e.target.closest?.('.thumb')) e.preventDefault(); });

function startDrag() {
  if (!drag || drag.active) return;
  drag.active = true;
  const li = drag.li;
  const rect = li.getBoundingClientRect();
  const ghost = li.cloneNode(true);
  const srcCanvas = li.querySelector('canvas');
  const ghostCanvas = ghost.querySelector('canvas');
  if (srcCanvas && ghostCanvas) {
    ghostCanvas.width = srcCanvas.width; ghostCanvas.height = srcCanvas.height;
    ghostCanvas.getContext('2d').drawImage(srcCanvas, 0, 0);
  }
  ghost.classList.add('drag-ghost');
  ghost.style.width = `${rect.width}px`;
  ghost.style.height = `${rect.height}px`;
  ghost.setAttribute('aria-hidden', 'true');
  document.body.append(ghost);
  drag.ghost = ghost;
  drag.offX = drag.startX - rect.left;
  drag.offY = drag.startY - rect.top;
  li.classList.add('dragging');
  document.body.classList.add('is-dragging');
  try { li.setPointerCapture(drag.pointerId); } catch { /* pointer already gone */ }
  navigator.vibrate?.(15);
  positionGhost();
}

function positionGhost() {
  drag.ghost.style.transform = `translate(${drag.x - drag.offX}px, ${drag.y - drag.offY}px)`;
}

function onDragMove(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  drag.x = e.clientX; drag.y = e.clientY;
  const moved = Math.hypot(drag.x - drag.startX, drag.y - drag.startY);
  if (!drag.active) {
    if (drag.type === 'mouse' && moved > MOVE_TOLERANCE) startDrag();
    else if (drag.type !== 'mouse' && moved > MOVE_TOLERANCE) { cancelPending(); return; } // a scroll
    if (!drag?.active) return;
  }
  e.preventDefault();
  positionGhost();
  updateDropTarget();
  autoScroll();
}

function isVerticalStrip() {
  const ol = el.thumbs;
  return getComputedStyle(ol).flexDirection.startsWith('column');
}

function updateDropTarget() {
  const vertical = isVerticalStrip();
  const items = [...el.thumbs.children].filter((n) => n !== drag.li);
  let target = items.length;
  for (let i = 0; i < items.length; i++) {
    const r = items[i].getBoundingClientRect();
    const mid = vertical ? r.top + r.height / 2 : r.left + r.width / 2;
    if ((vertical ? drag.y : drag.x) < mid) { target = i; break; }
  }
  drag.target = target;
  for (const n of el.thumbs.children) n.classList.remove('drop-before', 'drop-after');
  if (target < items.length) items[target].classList.add('drop-before');
  else if (items.length) items[items.length - 1].classList.add('drop-after');
}

let scrollRaf = 0;
function autoScroll() {
  cancelAnimationFrame(scrollRaf);
  if (!drag?.active) return;
  const box = el.thumbs.parentElement;
  const r = box.getBoundingClientRect();
  const vertical = isVerticalStrip();
  const pos = vertical ? drag.y : drag.x;
  const start = vertical ? r.top : r.left;
  const end = vertical ? r.bottom : r.right;
  const zone = 48;
  let delta = 0;
  if (pos < start + zone) delta = -Math.ceil((start + zone - pos) / 4);
  else if (pos > end - zone) delta = Math.ceil((pos - (end - zone)) / 4);
  if (delta) {
    if (vertical) box.scrollTop += delta; else box.scrollLeft += delta;
    updateDropTarget();
    scrollRaf = requestAnimationFrame(autoScroll);
  }
}

function cancelPending() {
  clearTimeout(drag?.timer);
  cleanupDrag();
}

function cleanupDrag() {
  window.removeEventListener('pointermove', onDragMove);
  window.removeEventListener('pointerup', onDragEnd);
  window.removeEventListener('pointercancel', onDragCancel);
  cancelAnimationFrame(scrollRaf);
  if (drag) {
    clearTimeout(drag.timer);
    drag.ghost?.remove();
    drag.li.classList.remove('dragging');
    for (const n of el.thumbs.children) n.classList.remove('drop-before', 'drop-after');
  }
  document.body.classList.remove('is-dragging');
  drag = null;
}

function onDragEnd(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  const d = drag;
  if (d.active) {
    dragJustEnded = true;
    setTimeout(() => { dragJustEnded = false; }, 50);
    const from = state.pages.findIndex((p) => p.id === d.li.dataset.pageId);
    cleanupDrag();
    if (d.target >= 0) movePage(from, d.target);
  } else {
    cleanupDrag();
  }
}

function onDragCancel(e) {
  if (!drag || e.pointerId !== drag.pointerId) return;
  cleanupDrag();
}

function movePage(from, to) {
  if (from < 0 || to < 0 || to > state.pages.length - 1 || from === to) {
    if (from === to) return;
  }
  const currentId = state.pages[state.current]?.id;
  const [page] = state.pages.splice(from, 1);
  state.pages.splice(Math.min(to, state.pages.length), 0, page);
  state.current = Math.max(0, state.pages.findIndex((p) => p.id === currentId));
  state.dirty = true;
  rebuildThumbs();
  updatePager();
  const idx = state.pages.indexOf(page);
  toast(t('toast.moved', { n: idx + 1 }));
}

// ---------------------------------------------------------------------------
// Main page view
// ---------------------------------------------------------------------------
let mainTask = null;
let viewScale = 1; // CSS px per PDF point
let renderToken = 0;

function updatePager() {
  const n = state.pages.length;
  el.pageIndicator.textContent = n ? t('page.indicator', { n: state.current + 1, total: n }) : '';
  updatePageScroll();
  el.btnMoveLeft.disabled = state.current <= 0;
  el.btnMoveRight.disabled = state.current >= n - 1;
  el.btnDeletePage.disabled = n === 0;
  state.pages.forEach((p, i) => {
    const li = thumbEls.get(p.id);
    if (!li) return;
    li.classList.toggle('current', i === state.current);
    const btn = li.querySelector('.thumb-btn');
    btn.setAttribute('aria-label', thumbLabel(i));
    if (i === state.current) btn.setAttribute('aria-current', 'page'); else btn.removeAttribute('aria-current');
  });
}

/** scrollFrac: where to land vertically on the new page (0 = top, 1 = bottom). */
async function goTo(index, { scrollFrac = 0 } = {}) {
  if (index < 0 || index >= state.pages.length) return;
  select(null);
  state.current = index;
  thumbEls.get(state.pages[index].id)?.scrollIntoView({ block: 'nearest', inline: 'nearest' });
  await renderCurrent({ scrollFrac });
}

// Zoom: state.zoom.mode is 'page' (whole page), 'width' (fit width) or 'custom' (scale in CSS px per pt).
// The page is always rendered at its exact display scale (sharp); during a gesture the current
// bitmap is only CSS-transformed, then re-rendered when the gesture ends. Added objects are
// positioned in PDF points × viewScale, so they stay aligned at every zoom level.
const ZOOM_STEP = 1.25;
const MIN_ZOOM_FACTOR = 0.5; // × fit-page
const MAX_ZOOM_FACTOR = 6; // × fit-width
let zoomPreview = null; // { scale0, pt, cx0, cy0 } while a pinch/wheel gesture is running

function fitScales(size) {
  const availW = Math.max(100, el.stage.clientWidth - 16);
  const availH = Math.max(100, el.stage.clientHeight - 16);
  return { page: Math.min(availW / size.w, availH / size.h), width: availW / size.w };
}

function clampScale(scale, size) {
  const fit = fitScales(size);
  return Math.min(Math.max(scale, fit.page * MIN_ZOOM_FACTOR), Math.max(fit.width * MAX_ZOOM_FACTOR, 3));
}

function scaleFor(size) {
  const fit = fitScales(size);
  if (state.zoom.mode === 'width') return fit.width;
  if (state.zoom.mode === 'custom') return clampScale(state.zoom.scale, size);
  return fit.page;
}

/** Page point (pt) currently under a client position. */
function pagePointAt(cx, cy) {
  const r = el.page.getBoundingClientRect();
  return { x: (cx - r.left) / viewScale, y: (cy - r.top) / viewScale };
}

function stageCenter() {
  const r = el.stage.getBoundingClientRect();
  return { cx: r.left + r.width / 2, cy: r.top + r.height / 2 };
}

/** Anchor that keeps the page point under (cx, cy) in place after a zoom change. */
function anchorAt(cx, cy) {
  return { ...pagePointAt(cx, cy), cx, cy };
}

function setZoom(zoom, anchor = anchorAt(stageCenter().cx, stageCenter().cy)) {
  state.zoom = zoom;
  return renderCurrent({ anchor });
}

function zoomBy(factor, anchor) {
  const page = currentPage();
  if (!page?.size) return;
  return setZoom({ mode: 'custom', scale: clampScale(viewScale * factor, page.size) }, anchor);
}

function updateZoomUI() {
  el.zoomValue.textContent = t('zoom.percent', { value: Math.round((viewScale * 72 / 96) * 100) });
  el.btnZoomWidth.setAttribute('aria-pressed', String(state.zoom.mode === 'width'));
  el.btnZoomPage.setAttribute('aria-pressed', String(state.zoom.mode === 'page'));
}

function previewZoom(scale, cx, cy) {
  const page = currentPage();
  if (!zoomPreview || !page?.size) return;
  const s = clampScale(scale, page.size);
  const { scale0, pt, cx0, cy0 } = zoomPreview;
  zoomPreview.scale = s;
  zoomPreview.cx = cx;
  zoomPreview.cy = cy;
  el.page.style.transformOrigin = `${pt.x * scale0}px ${pt.y * scale0}px`;
  el.page.style.transform = `translate(${cx - cx0}px, ${cy - cy0}px) scale(${s / scale0})`;
}

function startZoomPreview(cx, cy) {
  zoomPreview = { scale0: viewScale, scale: viewScale, pt: pagePointAt(cx, cy), cx0: cx, cy0: cy, cx, cy };
}

function commitZoomPreview() {
  if (!zoomPreview) return;
  const { scale, pt, cx, cy, scale0 } = zoomPreview;
  zoomPreview = null;
  if (Math.abs(scale - scale0) < 0.001) { el.page.style.transform = ''; return; }
  // The transform stays until the sharp bitmap is swapped in (no flash).
  setZoom({ mode: 'custom', scale }, { ...pt, cx, cy });
}

async function renderCurrent({ anchor = null, keepScroll = false, scrollFrac = 0 } = {}) {
  updatePager();
  const page = state.pages[state.current];
  if (!page) return;
  const token = ++renderToken;
  const src = state.sources.get(page.srcId);
  const p = await displayPage(page);
  if (token !== renderToken) return;
  const base = p.getViewport({ scale: 1 });
  page.size = { w: base.width, h: base.height };
  const scale = scaleFor(page.size);
  const cssW = base.width * scale; // exact: rounding would shift objects vs. the page
  const cssH = base.height * scale;
  let dpr = Math.min(window.devicePixelRatio || 1, 3);
  if (cssW * cssH * dpr * dpr > MAX_CANVAS_PIXELS) dpr = Math.sqrt(MAX_CANVAS_PIXELS / (cssW * cssH));
  const vp = p.getViewport({ scale: scale * dpr });
  mainTask?.cancel();
  // Render off-screen, then swap: avoids flashing a blank page.
  const canvas = document.createElement('canvas');
  canvas.width = Math.floor(vp.width);
  canvas.height = Math.floor(vp.height);
  // Form widgets are drawn as live inputs over the page, not on the canvas.
  const withForm = src.form.fields;
  mainTask = p.render({ canvas, canvasContext: canvas.getContext('2d'), viewport: vp,
    annotationMode: withForm ? pdfjsLib.AnnotationMode.ENABLE_FORMS : pdfjsLib.AnnotationMode.ENABLE });
  try {
    await Promise.all([mainTask.promise, withForm ? loadPageFields(page, base) : null]);
  } catch (err) {
    canvas.width = canvas.height = 0;
    if (err?.name !== 'RenderingCancelledException') reportError(new AppError('error.render', {}, err));
    return;
  }
  if (token !== renderToken || zoomPreview) { canvas.width = canvas.height = 0; return; }
  const samePage = el.page.dataset.pageId === page.id;
  const old = el.pageCanvas;
  canvas.id = 'page-canvas';
  canvas.setAttribute('role', 'img');
  canvas.setAttribute('aria-label', t('page.canvasAria', { n: state.current + 1 }));
  old.replaceWith(canvas);
  old.width = old.height = 0; // free the previous bitmap
  el.pageCanvas = canvas;
  viewScale = scale;
  el.page.style.transform = '';
  el.page.style.width = `${cssW}px`;
  el.page.style.height = `${cssH}px`;
  el.page.dataset.pageId = page.id;
  delete el.page.dataset.stale;
  p.cleanup();
  if (anchor && samePage) {
    el.stage.scrollLeft = el.page.offsetLeft + anchor.x * scale - (anchor.cx - el.stage.getBoundingClientRect().left);
    el.stage.scrollTop = el.page.offsetTop + anchor.y * scale - (anchor.cy - el.stage.getBoundingClientRect().top);
  } else if (!keepScroll || !samePage) {
    el.stage.scrollTop = scrollFrac * (el.stage.scrollHeight - el.stage.clientHeight);
    el.stage.scrollLeft = (el.stage.scrollWidth - el.stage.clientWidth) / 2;
  }
  updateZoomUI();
  updatePageScroll();
  renderFormFields(page);
  renderAnnots();
  if (page.images) renderImageHints(page); else refreshImageHints();
  document.dispatchEvent(new CustomEvent('pagerendered'));
}

// Any change of the visible area (window, keyboard, panels, mode) re-fits the page, keeping the centre.
let resizeTimer;
let lastStageSize = '';
new ResizeObserver(() => {
  const size = `${el.stage.clientWidth}x${el.stage.clientHeight}`;
  if (size === lastStageSize) return;
  lastStageSize = size;
  if (state.pages.length) el.page.dataset.stale = '1'; // a re-render is pending (used by tests)
  clearTimeout(resizeTimer);
  resizeTimer = setTimeout(() => {
    if (state.pages.length && !el.editor.hidden) renderCurrent({ anchor: anchorAt(stageCenter().cx, stageCenter().cy) });
  }, 120);
}).observe(el.stage);

// Pinch (two fingers) and double-tap on the stage. One-finger panning stays native (touch-action: pan-x pan-y).
let pinch = null;
let lastTap = null;
const dist = (a, b) => Math.hypot(a.clientX - b.clientX, a.clientY - b.clientY);
const mid = (a, b) => ({ x: (a.clientX + b.clientX) / 2, y: (a.clientY + b.clientY) / 2 });

el.stage.addEventListener('touchstart', (e) => {
  if (e.touches.length === 2 && state.pages.length) {
    cancelAnnotGesture();
    const [a, b] = e.touches;
    const m = mid(a, b);
    pinch = { d0: Math.max(dist(a, b), 1) };
    startZoomPreview(m.x, m.y);
    lastTap = null;
  } else if (e.touches.length > 2) {
    pinch = null;
  }
}, { passive: true });

el.stage.addEventListener('touchmove', (e) => {
  if (!pinch || e.touches.length < 2) return;
  if (e.cancelable) e.preventDefault(); // no browser zoom / scroll while pinching
  const [a, b] = e.touches;
  const m = mid(a, b);
  previewZoom(zoomPreview.scale0 * (dist(a, b) / pinch.d0), m.x, m.y);
}, { passive: false });

el.stage.addEventListener('touchend', (e) => {
  if (pinch) {
    if (e.touches.length < 2) { pinch = null; commitZoomPreview(); }
    return;
  }
  if (e.touches.length || e.changedTouches.length !== 1) return;
  const tch = e.changedTouches[0];
  if (e.target.closest?.('.annot, .form-field, button, .ctxbar')) { lastTap = null; return; }
  const now = performance.now();
  if (lastTap && now - lastTap.time < 320 && Math.hypot(tch.clientX - lastTap.x, tch.clientY - lastTap.y) < 30) {
    lastTap = null;
    e.preventDefault(); // no synthetic click / browser zoom
    toggleZoomAt(tch.clientX, tch.clientY);
  } else {
    lastTap = { time: now, x: tch.clientX, y: tch.clientY };
  }
}, { passive: false });

el.stage.addEventListener('touchcancel', () => { if (pinch) { pinch = null; commitZoomPreview(); } });

function toggleZoomAt(cx, cy) {
  const page = currentPage();
  if (!page?.size) return;
  const fit = fitScales(page.size);
  if (state.zoom.mode === 'page' || viewScale <= fit.page * 1.05) {
    setZoom({ mode: 'custom', scale: clampScale(Math.max(fit.page * 2.5, fit.width * 1.5), page.size) }, anchorAt(cx, cy));
  } else {
    setZoom({ mode: 'page' }, anchorAt(cx, cy));
  }
}

el.stage.addEventListener('dblclick', (e) => {
  if (e.target.closest('.annot, .form-field, button')) return;
  toggleZoomAt(e.clientX, e.clientY);
});

// Ctrl/⌘ + wheel or trackpad pinch on desktop.
let wheelTimer;
el.stage.addEventListener('wheel', (e) => {
  if (!e.ctrlKey && !e.metaKey) return;
  if (!state.pages.length) return;
  e.preventDefault();
  if (!zoomPreview) startZoomPreview(e.clientX, e.clientY);
  previewZoom(zoomPreview.scale * Math.exp(-e.deltaY * 0.01), e.clientX, e.clientY);
  clearTimeout(wheelTimer);
  wheelTimer = setTimeout(commitZoomPreview, 180);
}, { passive: false });

// Swipe left / right with one finger turns the page, once the page cannot pan further that way.
let swipe = null;
const SWIPE_MIN = 60; // px
const canScrollX = (dir) => (dir > 0
  ? el.stage.scrollLeft < el.stage.scrollWidth - el.stage.clientWidth - 1
  : el.stage.scrollLeft > 1);
el.stage.addEventListener('touchstart', (e) => {
  const tch = e.touches[0];
  swipe = e.touches.length === 1 && state.pages.length > 1
    && !e.target.closest?.('.annot, .form-field, .pdf-image-hint, button, .ctxbar, [contenteditable]')
    ? { x: tch.clientX, y: tch.clientY, time: performance.now(), next: !canScrollX(1), prev: !canScrollX(-1) }
    : null;
}, { passive: true });
el.stage.addEventListener('touchmove', (e) => { if (e.touches.length > 1 || drag?.active) swipe = null; }, { passive: true });
el.stage.addEventListener('touchend', (e) => {
  const s = swipe;
  swipe = null;
  if (!s || e.touches.length || pinch || drag?.active) return;
  const tch = e.changedTouches[0];
  const dx = tch.clientX - s.x;
  const dy = tch.clientY - s.y;
  if (Math.abs(dx) < SWIPE_MIN || Math.abs(dx) < Math.abs(dy) * 1.5 || performance.now() - s.time > 800) return;
  lastTap = null;
  if (dx < 0 && s.next) goTo(state.current + 1);
  else if (dx > 0 && s.prev) goTo(state.current - 1);
});
el.stage.addEventListener('touchcancel', () => { swipe = null; });

// Mouse wheel / trackpad: scrolling past the bottom (top) of a page continues on the next (previous) one.
let wheelPage = { sum: 0, time: 0, lock: 0 };
el.stage.addEventListener('wheel', (e) => {
  if (e.ctrlKey || e.metaKey || !state.pages.length || e.target.closest('[contenteditable], .menu')) return;
  const dy = e.deltaY * (e.deltaMode === 1 ? 16 : e.deltaMode === 2 ? el.stage.clientHeight : 1);
  if (!dy || Math.abs(e.deltaX) > Math.abs(dy)) return;
  const max = el.stage.scrollHeight - el.stage.clientHeight;
  const atEdge = dy > 0 ? el.stage.scrollTop >= max - 1 : el.stage.scrollTop <= 1;
  const now = performance.now();
  if (!atEdge || now < wheelPage.lock) { wheelPage.sum = 0; return; }
  if (now - wheelPage.time > 300 || Math.sign(wheelPage.sum) !== Math.sign(dy)) wheelPage.sum = 0;
  wheelPage.time = now;
  wheelPage.sum += dy;
  if (Math.abs(wheelPage.sum) < 80) return;
  const target = state.current + (dy > 0 ? 1 : -1);
  wheelPage = { sum: 0, time: now, lock: now + 400 }; // trackpad inertia does not skip pages
  if (target >= 0 && target < state.pages.length) {
    e.preventDefault();
    goTo(target, { scrollFrac: dy > 0 ? 0 : 1 });
  }
}, { passive: false });

// Whole-document scrollbar (mouse / trackpad). The document is seen as the pages one below the
// other: the thumb's size and position follow the page and the scroll position inside it.
function scrollMetrics() {
  const n = state.pages.length;
  const sh = Math.max(el.stage.scrollHeight, 1);
  const vis = Math.min(1, el.stage.clientHeight / sh); // visible fraction of one page
  const pos = state.current + el.stage.scrollTop / sh; // in pages from the top of the document
  return { n, vis, pos };
}
function updatePageScroll() {
  const n = state.pages.length;
  el.pageScroll.hidden = n < 2;
  if (n < 2) return;
  const { vis, pos } = scrollMetrics();
  const track = el.pageScroll.clientHeight;
  const hRaw = (vis / n) * track;
  const h = Math.max(28, hRaw);
  const span = 1 - vis / n;
  const top = span > 0 ? (pos / n / span) * (track - h) : 0;
  el.pageScrollThumb.style.height = `${h}px`;
  el.pageScrollThumb.style.transform = `translateY(${Math.max(0, Math.min(track - h, top))}px)`;
  el.pageScroll.setAttribute('aria-valuemax', String(n));
  el.pageScroll.setAttribute('aria-valuenow', String(state.current + 1));
  el.pageScroll.setAttribute('aria-valuetext', t('page.indicator', { n: state.current + 1, total: n }));
}
/** Pointer position on the track -> page index and vertical fraction within that page. */
function scrollTargetAt(clientY, grabOffset = null) {
  const { n, vis } = scrollMetrics();
  const r = el.pageScroll.getBoundingClientRect();
  const h = el.pageScrollThumb.offsetHeight;
  const top = grabOffset == null ? clientY - r.top - h / 2 : clientY - r.top - grabOffset;
  const ratio = Math.max(0, Math.min(1, top / Math.max(1, r.height - h)));
  const pos = ratio * n * (1 - vis / n); // 0 .. n - vis
  // Whole page visible: snap to the nearest page; otherwise the page under the thumb's top.
  const index = Math.min(n - 1, vis > 0.999 ? Math.round(pos) : Math.floor(pos));
  const within = Math.max(0, pos - index); // 0 .. 1 - vis
  return { index, frac: Math.max(0, Math.min(1, within / Math.max(1e-6, 1 - vis))) };
}
let scrollDrag = null;
function scrollDocTo({ index, frac }) {
  if (index !== state.current) { goTo(index, { scrollFrac: frac }); return; }
  el.stage.scrollTop = frac * (el.stage.scrollHeight - el.stage.clientHeight);
}
el.pageScroll.addEventListener('pointerdown', (e) => {
  if (e.button !== 0 || !state.pages.length) return;
  e.preventDefault();
  const thumb = el.pageScrollThumb.getBoundingClientRect();
  const onThumb = e.clientY >= thumb.top && e.clientY <= thumb.bottom;
  scrollDrag = { id: e.pointerId, grab: onThumb ? e.clientY - thumb.top : el.pageScrollThumb.offsetHeight / 2 };
  el.pageScroll.setPointerCapture(e.pointerId);
  el.pageScroll.classList.add('dragging');
  el.pageScroll.focus({ preventScroll: true });
  if (!onThumb) scrollDocTo(scrollTargetAt(e.clientY, scrollDrag.grab));
});
el.pageScroll.addEventListener('pointermove', (e) => {
  if (scrollDrag?.id !== e.pointerId) return;
  scrollDocTo(scrollTargetAt(e.clientY, scrollDrag.grab));
});
const endScrollDrag = (e) => {
  if (scrollDrag?.id !== e.pointerId) return;
  scrollDrag = null;
  el.pageScroll.classList.remove('dragging');
};
el.pageScroll.addEventListener('pointerup', endScrollDrag);
el.pageScroll.addEventListener('pointercancel', endScrollDrag);
el.pageScroll.addEventListener('wheel', (e) => {
  e.preventDefault();
  const ev = new WheelEvent('wheel', e); // same paging rules as over the page
  el.stage.dispatchEvent(ev);
  if (!ev.defaultPrevented) el.stage.scrollTop += e.deltaY * (e.deltaMode === 1 ? 16 : 1);
}, { passive: false });
el.pageScroll.addEventListener('keydown', (e) => {
  const keys = { ArrowDown: 1, ArrowUp: -1, PageDown: 1, PageUp: -1 };
  if (e.key in keys) { e.preventDefault(); e.stopPropagation(); goTo(state.current + keys[e.key]); }
  if (e.key === 'Home' || e.key === 'End') {
    e.preventDefault(); e.stopPropagation();
    goTo(e.key === 'Home' ? 0 : state.pages.length - 1);
  }
});
new ResizeObserver(() => updatePageScroll()).observe(el.pageScroll);

// ---------------------------------------------------------------------------
// Annotations (editable objects until export)
// ---------------------------------------------------------------------------
function currentPage() { return state.pages[state.current]; }

function measureBaseline() {
  const box = document.createElement('div');
  box.className = 'annot-text-measure';
  box.textContent = 'Hg'; // i18n-ignore: hidden glyphs used only to measure the font baseline
  const marker = document.createElement('span');
  marker.style.cssText = 'display:inline-block;width:1px;height:0;vertical-align:baseline';
  box.append(marker);
  document.body.append(box);
  const ratio = (marker.getBoundingClientRect().top - box.getBoundingClientRect().top) / 100;
  box.remove();
  if (ratio > 0.5 && ratio < 1.3) baselineRatio = ratio;
}

function renderAnnots() {
  const page = currentPage();
  const layer = el.annotLayer;
  if (!page) {
    stopEditing();
    layer.replaceChildren();
    return;
  }
  // Nodes are reused across re-renders (zoom, resize) so a text being edited keeps focus and caret.
  const ids = new Set(page.annots.map((a) => a.id));
  if (editing && !ids.has(editing)) stopEditing();
  for (const n of [...layer.children]) if (!ids.has(n.dataset.annotId)) n.remove();
  for (const a of page.annots) {
    const node = annotNode(a.id);
    if (node) layoutAnnot(node, a);
    else layer.append(makeAnnotEl(a));
  }
  updateSelectionUI();
}

function makeAnnotEl(a) {
  const node = document.createElement('div');
  node.className = `annot annot-${a.type}`;
  node.dataset.annotId = a.id;
  node.tabIndex = isEditing() ? 0 : -1;
  node.setAttribute('role', 'button');
  if (a.type === 'image') {
    const img = document.createElement('img');
    img.src = state.images.get(a.imageId).url;
    img.alt = '';
    img.draggable = false;
    node.append(img);
    const handle = document.createElement('span');
    handle.className = 'resize-handle';
    handle.setAttribute('aria-hidden', 'true');
    handle.addEventListener('pointerdown', (e) => startAnnotGesture(e, a, 'resize'));
    node.append(handle);
  } else {
    const label = document.createElement('span');
    label.className = 'annot-label';
    label.spellcheck = false;
    label.addEventListener('input', () => onLabelInput(a, label));
    label.addEventListener('keydown', (e) => onLabelKey(e, a));
    label.addEventListener('beforeinput', (e) => { if (e.inputType.startsWith('format')) e.preventDefault(); });
    label.addEventListener('paste', (e) => {
      // Plain text only (needed where contenteditable="plaintext-only" is not supported).
      e.preventDefault();
      const text = (e.clipboardData?.getData('text/plain') || '').replace(/\r\n?/g, '\n');
      document.execCommand('insertText', false, a.type === 'date' ? text.replace(/\n/g, ' ') : text);
    });
    node.append(label);
    node.addEventListener('click', () => {
      // Second tap on an already selected text: edit it in place (focus inside a click keeps
      // iOS willing to open the keyboard).
      if (pendingEdit === a.id) startEditing(a);
      pendingEdit = null;
    });
  }
  node.addEventListener('pointerdown', (e) => startAnnotGesture(e, a, 'move'));
  node.addEventListener('keydown', (e) => onAnnotKey(e, a));
  layoutAnnot(node, a);
  return node;
}

function annotAria(a) {
  if (a.pdfImage) return t('image.aria');
  if (a.type === 'image') return t('annot.signatureAria');
  return t(a.type === 'date' ? 'annot.dateAria' : 'annot.textAria', { text: a.text });
}

function layoutAnnot(node, a) {
  node.style.left = `${a.x * viewScale}px`;
  node.style.top = `${a.y * viewScale}px`;
  if (a.type === 'image') {
    node.style.width = `${a.w * viewScale}px`;
    node.style.height = `${a.h * viewScale}px`;
  } else {
    node.style.fontSize = `${a.fontSize * viewScale}px`;
    node.style.fontWeight = a.bold ? '700' : '400';
    node.style.fontStyle = a.italic ? 'italic' : 'normal';
    node.style.color = a.color || COLORS[0].value;
    node.style.textAlign = a.align || 'left';
    // Never rewrite the text under the caret.
    if (editing !== a.id) node.querySelector('.annot-label').textContent = a.text || ' ';
  }
  node.setAttribute('aria-label', annotAria(a));
  node.classList.toggle('selected', state.selected === a.id);
  node.classList.toggle('invalid', a.type !== 'image' && unsupportedChars(a.text).length > 0);
}

function annotNode(id) { return el.annotLayer.querySelector(`[data-annot-id="${id}"]`); }
function findAnnot(id) { return currentPage()?.annots.find((a) => a.id === id); }

function textBoxSize(a) {
  const node = annotNode(a.id);
  if (node) {
    const r = node.getBoundingClientRect();
    return { w: r.width / viewScale, h: r.height / viewScale };
  }
  const lines = a.text.split('\n');
  return { w: Math.max(...lines.map((l) => l.length)) * a.fontSize * 0.55, h: lines.length * a.fontSize * 1.2 };
}

function clampAnnot(a) {
  const page = currentPage();
  if (!page?.size) return;
  const size = a.type === 'image' ? { w: a.w, h: a.h } : textBoxSize(a);
  a.x = Math.min(Math.max(a.x, 0), Math.max(0, page.size.w - size.w));
  a.y = Math.min(Math.max(a.y, 0), Math.max(0, page.size.h - size.h));
}

function addAnnot(a) {
  const page = currentPage();
  if (!page) return;
  page.annots.push(a);
  state.dirty = true;
  const node = makeAnnotEl(a);
  el.annotLayer.append(node);
  clampAnnot(a);
  layoutAnnot(node, a);
  select(a.id);
}

function centerOf(w, h) {
  const { size, annots } = currentPage();
  // Cascade new items so they never land exactly on top of each other.
  const shift = (annots.length % 8) * 18;
  return {
    x: Math.min(Math.max(0, (size.w - w) / 2 + shift), Math.max(0, size.w - w)),
    y: Math.min(Math.max(0, (size.h - h) / 2 + shift), Math.max(0, size.h - h)),
  };
}

const TEXT_DEFAULTS = { bold: false, italic: false, color: '#000000', align: 'left' };

function addText() {
  const fontSize = DEFAULT_FONT;
  const text = t('annot.defaultText');
  const pos = centerOf(text.length * fontSize * 0.55, fontSize * 1.2);
  const a = { id: uid('a'), type: 'text', text, fontSize, ...TEXT_DEFAULTS, ...pos };
  addAnnot(a);
  startEditing(a, { selectAll: true });
}

function addDate() {
  const fontSize = DEFAULT_FONT;
  const text = formatDate(new Date());
  const pos = centerOf(text.length * fontSize * 0.55, fontSize * 1.2);
  addAnnot({ id: uid('a'), type: 'date', text, fontSize, ...TEXT_DEFAULTS, ...pos });
  toast(t('toast.dateInserted', { date: text }));
}

function addImageAnnot(imageId) {
  const img = state.images.get(imageId);
  const { size } = currentPage();
  const w = Math.min(size.w * 0.4, 220);
  const h = (w * img.height) / img.width;
  addAnnot({ id: uid('a'), type: 'image', imageId, w, h, ...centerOf(w, h) });
}

function select(id) {
  if (editing && editing !== id) stopEditing();
  if (state.selected && state.selected !== id) dropUnchangedImage(state.selected);
  state.selected = id;
  for (const n of el.annotLayer.children) n.classList.toggle('selected', n.dataset.annotId === id);
  updateSelectionUI();
}

function updateSelectionUI() {
  const a = state.selected && findAnnot(state.selected);
  if (!a) state.selected = null;
  const isText = !!a && a.type !== 'image';
  // Text: the formatting bar replaces the toolbar. Signature: the toolbar stays (no layout jump).
  el.formatbar.hidden = !isText;
  el.toolbar.hidden = isText;
  document.body.classList.toggle('has-selection', !!a);
  positionCtxbar();
  if (!isText) {
    closeFormatMenus();
    return;
  }
  el.sizeValue.textContent = t('selection.size', { size: Math.round(a.fontSize) });
  el.btnSizeDown.disabled = a.fontSize <= MIN_FONT;
  el.btnSizeUp.disabled = a.fontSize >= MAX_FONT;
  el.btnBold.setAttribute('aria-pressed', String(!!a.bold));
  el.btnItalic.setAttribute('aria-pressed', String(!!a.italic));
  const color = a.color || COLORS[0].value;
  el.colorSwatch.style.background = color;
  for (const item of el.colorMenu.children) item.setAttribute('aria-checked', String(item.dataset.value === color));
  const align = ALIGNS.find((x) => x.value === (a.align || 'left'));
  el.alignIcon.setAttribute('href', align.icon);
  for (const item of el.alignMenu.children) item.setAttribute('aria-checked', String(item.dataset.value === align.value));
  const label = annotNode(a.id)?.querySelector('.annot-label');
  if (label) label.setAttribute('aria-invalid', String(unsupportedChars(a.text).length > 0));
}

// --- In-place text editing ------------------------------------------------------------------
let editing = null; // id of the text annotation being typed into
let pendingEdit = null; // id of a selected text tapped again without moving

function editorLabel() { return editing ? annotNode(editing)?.querySelector('.annot-label') : null; }

function readLabel(label) {
  let text = label.innerText.replace(/\r\n?/g, '\n');
  if (label.lastChild?.nodeName === 'BR') text = text.replace(/\n$/, '');
  return text;
}

function startEditing(a, { selectAll = false } = {}) {
  if (!a || a.type === 'image' || !isEditing()) return;
  if (state.selected !== a.id) select(a.id);
  const node = annotNode(a.id);
  if (!node) return;
  const label = node.querySelector('.annot-label');
  if (editing !== a.id) {
    stopEditing();
    editing = a.id;
    node.classList.add('editing');
    label.contentEditable = 'plaintext-only';
    if (label.contentEditable !== 'plaintext-only') label.contentEditable = 'true';
    label.setAttribute('role', 'textbox');
    label.setAttribute('aria-multiline', String(a.type === 'text'));
    label.setAttribute('aria-label', t('selection.textField'));
    if (!a.text) label.textContent = '';
  }
  document.body.classList.add('text-editing');
  label.focus({ preventScroll: true });
  const range = document.createRange();
  range.selectNodeContents(label);
  if (!selectAll) range.collapse(false);
  const sel = getSelection();
  sel.removeAllRanges();
  sel.addRange(range);
  updateSelectionUI();
  requestAnimationFrame(keepEditedVisible);
}

function stopEditing() {
  if (!editing) return;
  const id = editing;
  editing = null;
  document.body.classList.remove('text-editing');
  el.stageInner.style.paddingBottom = '';
  const a = findAnnot(id);
  const node = annotNode(id);
  if (node) {
    const label = node.querySelector('.annot-label');
    if (document.activeElement === label) label.blur();
    node.classList.remove('editing');
    label.removeAttribute('contenteditable');
    for (const attr of ['role', 'aria-multiline', 'aria-label', 'aria-invalid']) label.removeAttribute(attr);
  }
  positionCtxbar();
  if (!a) return;
  a.text = a.text.replace(/\n+$/, '');
  if (node) layoutAnnot(node, a);
  const bad = unsupportedChars(a.text);
  if (bad.length) showError('error.unsupportedCharsInput', { chars: bad.join(' ') });
}

function onLabelInput(a, label) {
  a.text = readLabel(label);
  const node = annotNode(a.id);
  clampAnnot(a);
  layoutAnnot(node, a);
  updateSelectionUI();
  state.dirty = true;
  requestAnimationFrame(keepEditedVisible);
  requestAnimationFrame(positionCtxbar);
}

function onLabelKey(e, a) {
  e.stopPropagation(); // arrows and Delete edit the text, they do not move or remove the object
  if (e.key === 'Escape' || (e.key === 'Enter' && (a.type === 'date' || e.ctrlKey || e.metaKey))) {
    e.preventDefault();
    const node = annotNode(a.id);
    stopEditing();
    node?.focus({ preventScroll: true });
  }
}

/** Keep the caret (or the edited box) between the top of the stage and the formatting bar. */
function keepEditedVisible() {
  const node = editing && annotNode(editing);
  if (!node) return;
  const stageR = el.stage.getBoundingClientRect();
  const barR = el.formatbar.getBoundingClientRect();
  const bottom = Math.min(stageR.bottom, el.formatbar.hidden ? Infinity : barR.top) - 8;
  const covered = Math.max(0, stageR.bottom - bottom);
  el.stageInner.style.paddingBottom = covered > 8 ? `${covered + 8}px` : '';
  let r = node.getBoundingClientRect();
  const sel = getSelection();
  if (sel.rangeCount && node.contains(sel.anchorNode)) {
    const rects = sel.getRangeAt(0).getClientRects();
    const caret = rects[rects.length - 1];
    if (caret && caret.height) r = caret;
  }
  const top = stageR.top + 8;
  if (r.bottom > bottom) el.stage.scrollTop += Math.min(r.bottom - bottom, Math.max(0, r.top - top));
  else if (r.top < top) el.stage.scrollTop -= top - r.top;
  if (r.right > stageR.right - 8) el.stage.scrollLeft += r.right - stageR.right + 8;
  else if (r.left < stageR.left + 8) el.stage.scrollLeft -= stageR.left + 8 - r.left;
}

/**
 * Contextual bar: floats next to the selected object (above it, or below when there is no room),
 * never over it, kept inside the view and the safe area. Hidden while dragging or off screen.
 */
function positionCtxbar() {
  const a = state.selected && findAnnot(state.selected);
  const node = a && annotNode(a.id);
  const bar = el.ctxbar;
  if (!node || !isEditing() || gesture?.moved) {
    bar.hidden = true;
    return;
  }
  el.btnAnnotEdit.hidden = a.type === 'image' || editing === a.id;
  el.btnAnnotReplace.hidden = !a.pdfImage;
  bar.hidden = false;
  const host = bar.offsetParent.getBoundingClientRect();
  const stageR = el.stage.getBoundingClientRect();
  const r = node.getBoundingClientRect();
  const visibleBottom = Math.min(stageR.bottom, el.formatbar.hidden ? Infinity : el.formatbar.getBoundingClientRect().top);
  if (r.bottom < stageR.top || r.top > visibleBottom || r.right < stageR.left || r.left > stageR.right) {
    bar.hidden = true;
    return;
  }
  const gap = 20; // clears the selection outline and the resize handle
  const bw = bar.offsetWidth;
  const bh = bar.offsetHeight;
  let top = r.top - gap - bh;
  if (top < stageR.top + 4) top = r.bottom + gap;
  if (top + bh > visibleBottom - 4) top = Math.max(stageR.top + 4, r.top - gap - bh); // no room below either
  const inset = parseFloat(getComputedStyle(document.documentElement).getPropertyValue('--sar')) || 0;
  const minLeft = stageR.left + 8;
  const maxLeft = Math.max(minLeft, stageR.right - 8 - inset - bw);
  const left = Math.min(Math.max(r.left + r.width / 2 - bw / 2, minLeft), maxLeft);
  bar.style.left = `${left - host.left}px`;
  bar.style.top = `${top - host.top}px`;
}

// Virtual keyboard: --kb is the height hidden at the bottom of the layout viewport, so the
// formatting bar can sit right above the keyboard (iOS keeps fixed/grid content behind it).
function updateKeyboardInset() {
  const vv = window.visualViewport;
  const inset = vv ? Math.max(0, Math.round(window.innerHeight - vv.height - vv.offsetTop)) : 0;
  document.documentElement.style.setProperty('--kb', `${inset}px`);
  document.body.classList.toggle('keyboard-open', inset > 60);
  if (editing) requestAnimationFrame(keepEditedVisible);
  requestAnimationFrame(positionCtxbar);
}
window.visualViewport?.addEventListener('resize', updateKeyboardInset);
window.visualViewport?.addEventListener('scroll', updateKeyboardInset);
document.addEventListener('pagerendered', () => {
  if (editing) requestAnimationFrame(keepEditedVisible);
  requestAnimationFrame(positionCtxbar);
});

let gesture = null;
function startAnnotGesture(e, a, mode) {
  if (e.button !== 0 || !isEditing()) return;
  // While typing, taps inside the text place the caret natively; the ring around it still drags.
  if (editing === a.id && e.target.closest('.annot-label')) return;
  e.stopPropagation();
  e.preventDefault();
  const wasSelected = state.selected === a.id;
  if (!wasSelected) select(a.id);
  const node = annotNode(a.id);
  node.setPointerCapture(e.pointerId);
  pendingEdit = null;
  gesture = { a, mode, node, wasSelected, moved: false, pointerId: e.pointerId, sx: e.clientX, sy: e.clientY, x: a.x, y: a.y, w: a.w, h: a.h };
  node.addEventListener('pointermove', onAnnotMove);
  node.addEventListener('pointerup', endAnnotGesture);
  node.addEventListener('pointercancel', endAnnotGesture);
}

function onAnnotMove(e) {
  if (!gesture || e.pointerId !== gesture.pointerId) return;
  const g = gesture;
  if (!g.moved && Math.hypot(e.clientX - g.sx, e.clientY - g.sy) < 6) return;
  if (!g.moved) {
    el.ctxbar.hidden = true;
    markImageChanged(g.a);
  }
  g.moved = true;
  const dx = (e.clientX - g.sx) / viewScale;
  const dy = (e.clientY - g.sy) / viewScale;
  const { size } = currentPage();
  if (g.mode === 'move') {
    g.a.x = g.x + dx;
    g.a.y = g.y + dy;
  } else {
    const ratio = g.h / g.w;
    let w = Math.max(16, g.w + Math.max(dx, dy / ratio));
    w = Math.min(w, size.w - g.a.x, (size.h - g.a.y) / ratio);
    g.a.w = w;
    g.a.h = w * ratio;
  }
  clampAnnot(g.a);
  layoutAnnot(g.node, g.a);
  state.dirty = true;
}

function detachGesture() {
  const { node } = gesture;
  node.removeEventListener('pointermove', onAnnotMove);
  node.removeEventListener('pointerup', endAnnotGesture);
  node.removeEventListener('pointercancel', endAnnotGesture);
  gesture = null;
}

function cancelAnnotGesture() {
  if (gesture) detachGesture();
}

function endAnnotGesture(e) {
  if (!gesture || e.pointerId !== gesture.pointerId) return;
  const g = gesture;
  detachGesture();
  positionCtxbar();
  if (e.type === 'pointerup' && g.mode === 'move' && !g.moved && g.wasSelected && g.a.type !== 'image') pendingEdit = g.a.id;
}

function onAnnotKey(e, a) {
  if (e.target !== e.currentTarget) return;
  const step = e.shiftKey ? 10 : 1;
  const moves = { ArrowLeft: [-step, 0], ArrowRight: [step, 0], ArrowUp: [0, -step], ArrowDown: [0, step] };
  if (moves[e.key]) {
    e.preventDefault();
    a.x += moves[e.key][0];
    a.y += moves[e.key][1];
    clampAnnot(a);
    layoutAnnot(e.currentTarget, a);
    positionCtxbar();
    state.dirty = true;
  } else if (e.key === 'Enter' || e.key === ' ') {
    e.preventDefault();
    select(a.id);
    if (a.type !== 'image') startEditing(a);
  } else if (e.key === 'Delete' || e.key === 'Backspace') {
    e.preventDefault();
    deleteSelected();
  }
}

function deleteSelected() {
  const page = currentPage();
  if (!page || !state.selected) return;
  const id = state.selected;
  if (editing === id) {
    editing = null;
    document.body.classList.remove('text-editing');
    el.stageInner.style.paddingBottom = '';
  }
  const removed = page.annots.find((a) => a.id === id);
  markImageChanged(removed); // an image of the PDF stays hidden: it is deleted
  page.annots = page.annots.filter((a) => a.id !== id);
  annotNode(id)?.remove();
  state.dirty = true;
  select(null);
}

// --- Formatting: buttons never take the focus, so the keyboard stays open ----------------------
const COLORS = [
  { value: '#000000', key: 'color.black' },
  { value: '#1d4ed8', key: 'color.blue' },
  { value: '#b91c1c', key: 'color.red' },
  { value: '#15803d', key: 'color.green' },
];
const ALIGNS = [
  { value: 'left', key: 'align.left', icon: '#i-align-left' },
  { value: 'center', key: 'align.center', icon: '#i-align-center' },
  { value: 'right', key: 'align.right', icon: '#i-align-right' },
];

function applyFormat(change) {
  const a = findAnnot(state.selected);
  if (!a || a.type === 'image') return;
  Object.assign(a, change(a));
  const node = annotNode(a.id);
  layoutAnnot(node, a);
  clampAnnot(a);
  layoutAnnot(node, a);
  updateSelectionUI();
  state.dirty = true;
  const label = editorLabel();
  if (label && document.activeElement !== label) label.focus({ preventScroll: true });
  if (editing) requestAnimationFrame(keepEditedVisible);
  requestAnimationFrame(positionCtxbar);
}

function changeFontSize(delta) {
  applyFormat((a) => ({ fontSize: Math.min(MAX_FONT, Math.max(MIN_FONT, a.fontSize + delta)) }));
}

function buildFormatMenus() {
  const item = (entry, content, onPick) => {
    const b = document.createElement('button');
    b.type = 'button';
    b.className = 'menu-item';
    b.setAttribute('role', 'menuitemradio');
    b.dataset.value = entry.value;
    const text = document.createElement('span');
    text.textContent = t(entry.key);
    b.append(content, text);
    onPress(b, () => { onPick(entry.value); closeFormatMenus(); });
    return b;
  };
  el.colorMenu.replaceChildren(...COLORS.map((c) => {
    const sw = document.createElement('span');
    sw.className = 'swatch';
    sw.style.background = c.value;
    return item(c, sw, (color) => applyFormat(() => ({ color })));
  }));
  el.alignMenu.replaceChildren(...ALIGNS.map((x) => {
    const svg = document.createElementNS('http://www.w3.org/2000/svg', 'svg');
    svg.setAttribute('aria-hidden', 'true');
    const use = document.createElementNS('http://www.w3.org/2000/svg', 'use');
    use.setAttribute('href', x.icon);
    svg.append(use);
    return item(x, svg, (align) => applyFormat(() => ({ align })));
  }));
  updateSelectionUI();
}

// ---------------------------------------------------------------------------
// Page operations
// ---------------------------------------------------------------------------
async function deleteCurrentPage() {
  const n = state.current + 1;
  const ok = await confirmDialog({
    title: t('confirm.deletePage.title'),
    message: t('confirm.deletePage.message', { n }),
    ok: t('confirm.deletePage.ok'),
    danger: true,
  });
  if (!ok) return;
  const [removed] = state.pages.splice(state.current, 1);
  removed?.override?.task.destroy();
  state.dirty = true;
  select(null);
  if (!state.pages.length) {
    rebuildThumbs();
    resetDocument();
    toast(t('toast.pageDeleted', { n }));
    return;
  }
  state.current = Math.min(state.current, state.pages.length - 1);
  rebuildThumbs();
  await renderCurrent();
  toast(t('toast.pageDeleted', { n }));
}

function resetDocument() {
  for (const src of state.sources.values()) src.task.destroy();
  for (const page of state.pages) page.override?.task.destroy();
  state.sources.clear();
  for (const img of state.images.values()) URL.revokeObjectURL(img.url);
  state.images.clear();
  state.pages = [];
  state.current = 0;
  state.dirty = false;
  el.annotLayer.replaceChildren();
  el.formLayer.replaceChildren();
  delete el.formLayer.dataset.pageId;
  showEditor();
}

// ---------------------------------------------------------------------------
// Images already in the PDF: move, resize, replace, delete.
// A page image is editable when it is painted once by the page content (not inside a form
// XObject), axis-aligned and not covering most of the page (scans). While edited, the page
// is shown from a one-page copy where the image is hidden; the export hides it the same way
// and paints it again (original XObject, new matrix) or the replacement at the new place.
// ---------------------------------------------------------------------------
function libDocFor(src) {
  src.libDoc ??= PDFDocument.load(src.bytes, { ignoreEncryption: true, updateMetadata: false });
  return src.libDoc;
}

function streamBytes(obj) {
  if (obj instanceof PDFRawStream) return decodePDFRawStream(obj).decode();
  if (obj instanceof PDFStream) return obj.getContents();
  return new Uint8Array();
}

function pageContentBytes(doc, node) {
  const contents = node.Contents();
  const parts = [];
  if (contents instanceof PDFArray) {
    for (let i = 0; i < contents.size(); i++) parts.push(streamBytes(doc.context.lookup(contents.get(i))));
  } else if (contents) {
    parts.push(streamBytes(contents));
  }
  const total = parts.reduce((n, p) => n + p.length + 1, 0);
  const out = new Uint8Array(total);
  let at = 0;
  for (const p of parts) { out.set(p, at); at += p.length; out[at++] = 0x0a; }
  return out;
}

async function detectPageImages(page) {
  if (page.images) return page.images;
  const src = state.sources.get(page.srcId);
  try {
    const doc = await libDocFor(src);
    const node = doc.getPage(page.srcIndex).node;
    const xobjects = node.Resources()?.lookupMaybe(PDFName.of('XObject'), PDFDict);
    const imageRefs = new Map(); // resource name -> object identity (several names may share one image)
    for (const [key, value] of xobjects?.entries() ?? []) {
      const obj = doc.context.lookup(value);
      if (obj instanceof PDFStream && obj.dict.get(PDFName.of('Subtype'))?.toString() === '/Image') imageRefs.set(key.decodeText(), String(value));
    }
    const p = await src.pdf.getPage(page.srcIndex + 1);
    const base = p.getViewport({ scale: 1 });
    const [m0, m1, m2, m3, m4, m5] = base.transform;
    const toVisual = (x, y) => [m0 * x + m2 * y + m4, m1 * x + m3 * y + m5];
    const area = base.width * base.height;
    const placements = scanXObjectPlacements(imageRefs.size ? pageContentBytes(doc, node) : new Uint8Array())
      .filter((f) => imageRefs.has(f.name));
    const uses = new Map();
    for (const f of placements) uses.set(imageRefs.get(f.name), (uses.get(imageRefs.get(f.name)) || 0) + f.count);
    page.images = placements
      .filter((f) => uses.get(imageRefs.get(f.name)) === 1) // painted once on the page: safe to move alone
      .map((f) => {
        const user = placementBox(f.ctm);
        const [ax, ay] = toVisual(user.x0, user.y0);
        const [bx, by] = toVisual(user.x1, user.y1);
        return { name: f.name, ctm: f.ctm, user, aligned: user.aligned,
          x: Math.min(ax, bx), y: Math.min(ay, by), w: Math.abs(bx - ax), h: Math.abs(by - ay) };
      })
      .filter((img) => img.aligned && img.w >= 8 && img.h >= 8 && img.w * img.h < area * 0.8);
  } catch (err) {
    console.warn('image detection', err);
    page.images = [];
  }
  return page.images;
}

function pdfImageAnnot(page, name) {
  return page.annots.find((a) => a.pdfImage?.name === name);
}

/** Dashed outlines on editable images (editing mode); a tap selects the image. */
function renderImageHints(page) {
  const layer = el.imageLayer;
  layer.replaceChildren();
  if (!page || !isEditing() || !page.images || el.page.dataset.pageId !== page.id) return;
  for (const img of page.images) {
    if (pdfImageAnnot(page, img.name) || page.hiddenImages?.has(img.name)) continue;
    const hint = document.createElement('div');
    hint.className = 'pdf-image-hint';
    hint.setAttribute('role', 'button');
    hint.tabIndex = 0;
    hint.setAttribute('aria-label', t('image.hintAria'));
    hint.style.left = `${img.x * viewScale}px`;
    hint.style.top = `${img.y * viewScale}px`;
    hint.style.width = `${img.w * viewScale}px`;
    hint.style.height = `${img.h * viewScale}px`;
    const pick = () => selectPdfImage(page, img).catch(reportError);
    hint.addEventListener('click', pick);
    hint.addEventListener('keydown', (e) => { if (e.key === 'Enter' || e.key === ' ') { e.preventDefault(); pick(); } });
    layer.append(hint);
  }
}

async function refreshImageHints() {
  const page = currentPage();
  if (!page || !isEditing()) { el.imageLayer.replaceChildren(); return; }
  await detectPageImages(page);
  if (currentPage() === page) renderImageHints(page);
}

/** Show the image as a selectable object: a crop of the rendered page, exactly over the original. */
async function selectPdfImage(page, img) {
  const k = el.pageCanvas.width / parseFloat(el.page.style.width);
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(img.w * viewScale * k));
  c.height = Math.max(1, Math.round(img.h * viewScale * k));
  c.getContext('2d').drawImage(el.pageCanvas, img.x * viewScale * k, img.y * viewScale * k, c.width, c.height, 0, 0, c.width, c.height);
  const imageId = registerImage({ bytes: await canvasToPng(c), width: c.width, height: c.height });
  c.width = c.height = 0;
  const a = { id: uid('a'), type: 'image', imageId, x: img.x, y: img.y, w: img.w, h: img.h,
    pdfImage: { name: img.name, ctm: img.ctm, user: img.user, changed: false, replaced: false } };
  page.annots.push(a);
  el.annotLayer.append(makeAnnotEl(a));
  select(a.id);
  renderImageHints(page);
}

/** First real change (move, resize, replace, delete): hide the original under the object. */
function markImageChanged(a) {
  if (!a?.pdfImage || a.pdfImage.changed) return;
  a.pdfImage.changed = true;
  const page = state.pages.find((p) => p.annots.includes(a)) || currentPage();
  page.hiddenImages ??= new Set();
  page.hiddenImages.add(a.pdfImage.name);
  state.dirty = true;
  refreshPageBackground(page).catch(reportError);
}

/** An image only selected (never changed) is dropped on deselection: the page stays as it was. */
function dropUnchangedImage(id) {
  const page = currentPage();
  const a = page?.annots.find((x) => x.id === id);
  if (!a?.pdfImage || a.pdfImage.changed) return;
  page.annots = page.annots.filter((x) => x !== a);
  annotNode(a.id)?.remove();
  const img = state.images.get(a.imageId);
  if (img) { URL.revokeObjectURL(img.url); state.images.delete(a.imageId); }
  renderImageHints(page);
}

/** Replace page resources so that `names` paint nothing; returns the original XObject refs. */
function hideXObjects(doc, pdfPage, names) {
  const ctx = doc.context;
  const node = pdfPage.node;
  const resources = (node.Resources() || ctx.obj({})).clone(ctx);
  const xobjects = (resources.lookupMaybe(PDFName.of('XObject'), PDFDict) || ctx.obj({})).clone(ctx);
  const empty = ctx.register(ctx.formXObject([], { BBox: [0, 0, 0, 0] }));
  const originals = new Map();
  for (const name of names) {
    const key = PDFName.of(name);
    if (!xobjects.has(key)) continue;
    originals.set(name, xobjects.get(key));
    xobjects.set(key, empty);
  }
  resources.set(PDFName.of('XObject'), xobjects);
  node.set(PDFName.of('Resources'), resources); // own copy: other pages sharing resources keep theirs
  return originals;
}

const backgroundJobs = new Map(); // pageId -> version
async function refreshPageBackground(page) {
  const version = (backgroundJobs.get(page.id) || 0) + 1;
  backgroundJobs.set(page.id, version);
  const src = state.sources.get(page.srcId);
  const doc = await libDocFor(src);
  const one = await PDFDocument.create({ updateMetadata: false });
  const [copy] = await one.copyPages(doc, [page.srcIndex]);
  one.addPage(copy);
  hideXObjects(one, copy, page.hiddenImages);
  if (src.form.fields) {
    // Field widgets stay live inputs over the page: keep them off the background too.
    const annots = copy.node.Annots();
    if (annots) {
      const keep = [];
      for (let i = 0; i < annots.size(); i++) {
        const dict = one.context.lookupMaybe(annots.get(i), PDFDict);
        if (dict?.get(PDFName.of('Subtype'))?.toString() !== '/Widget') keep.push(annots.get(i));
      }
      copy.node.set(PDFName.of('Annots'), one.context.obj(keep));
    }
  }
  const bytes = await one.save({ updateFieldAppearances: false });
  if (backgroundJobs.get(page.id) !== version) return;
  const task = pdfjsLib.getDocument({ ...PDFJS_OPTIONS, data: bytes });
  const pdf = await task.promise;
  if (backgroundJobs.get(page.id) !== version || !state.pages.includes(page)) { task.destroy(); return; }
  page.override?.task.destroy();
  page.override = { pdf, task };
  if (currentPage() === page) await renderCurrent({ keepScroll: true });
  releaseThumb(page.id);
  queueThumb(page.id);
}

/** pdf.js page to display: the edited background when an image was changed, else the source. */
function displayPage(page) {
  if (page.override) return page.override.pdf.getPage(1);
  return state.sources.get(page.srcId).pdf.getPage(page.srcIndex + 1);
}

async function replaceSelectedImage(file) {
  const a = findAnnot(state.selected);
  if (!a?.pdfImage) return;
  const img = await normalizeImage(file);
  const old = state.images.get(a.imageId);
  if (old) { URL.revokeObjectURL(old.url); state.images.delete(a.imageId); }
  a.imageId = registerImage(img);
  a.h = (a.w * img.height) / img.width; // keep the width, follow the new proportions
  a.pdfImage.replaced = true;
  clampAnnot(a);
  annotNode(a.id).replaceWith(makeAnnotEl(a));
  select(a.id);
  markImageChanged(a);
}

// ---------------------------------------------------------------------------
// AcroForm fields: native inputs laid over the page (text, checkbox, radio, choice).
// Values live in src.values (field name -> value) until export; the source bytes never change.
// ---------------------------------------------------------------------------
const WIDGET = pdfjsLib.AnnotationType.WIDGET;

async function readFormInfo(pdf) {
  const meta = await pdf.getMetadata().catch(() => null);
  return { fields: !!meta?.info?.IsAcroFormPresent, xfa: !!meta?.info?.IsXFAPresent };
}

function noticeForms(srcIds) {
  const forms = srcIds.map((id) => state.sources.get(id)?.form).filter(Boolean);
  if (forms.some((f) => f.xfa && !f.fields)) toast(t('form.xfaPure'), { error: true, duration: 10000 });
  else if (forms.some((f) => f.xfa)) toast(t('form.xfaHybrid'), { duration: 8000 });
  else if (forms.some((f) => f.fields) && !isEditing()) toast(t('form.detected'), { duration: 6000 });
}

async function loadPageFields(page, base) {
  if (page.fields) return page.fields;
  const p = await state.sources.get(page.srcId).pdf.getPage(page.srcIndex + 1); // widgets of the source page
  const annots = await p.getAnnotations({ intent: 'display' });
  page.fields = annots
    .filter((a) => a.annotationType === WIDGET && a.fieldName && !a.hidden && !a.pushButton
      && ['Tx', 'Btn', 'Ch'].includes(a.fieldType))
    .map((a) => {
      // PDF user space -> visual pt (top-left origin), through the page's own viewport transform.
      const [m0, m1, m2, m3, m4, m5] = base.transform;
      const pt = (x, y) => [m0 * x + m2 * y + m4, m1 * x + m3 * y + m5];
      const [x1, y1] = pt(a.rect[0], a.rect[1]);
      const [x2, y2] = pt(a.rect[2], a.rect[3]);
      let initial = a.fieldValue;
      if (a.fieldType === 'Ch') initial = Array.isArray(initial) ? (initial[0] ?? '') : (initial ?? '');
      else if (a.fieldType === 'Btn') initial = initial ?? 'Off';
      else initial = initial ?? '';
      return {
        id: a.id, name: a.fieldName, type: a.fieldType, initial,
        kind: a.fieldType === 'Tx' ? (a.multiLine ? 'textarea' : 'text')
          : a.fieldType === 'Ch' ? 'choice' : a.checkBox ? 'checkbox' : 'radio',
        readOnly: !!a.readOnly, maxLen: a.maxLen || 0, label: a.alternativeText || a.fieldName,
        exportValue: a.exportValue, buttonValue: a.buttonValue, options: a.options || [],
        fontSize: a.defaultAppearanceData?.fontSize || 0,
        x: Math.min(x1, x2), y: Math.min(y1, y2), w: Math.abs(x2 - x1), h: Math.abs(y2 - y1),
      };
    });
  return page.fields;
}

function fieldValue(src, f) {
  return src.values.has(f.name) ? src.values.get(f.name) : f.initial;
}

function setFieldValue(src, f, value, origin) {
  src.values.set(f.name, value);
  state.dirty = true;
  // Other widgets of the same field on this page show the same value.
  for (const node of el.formLayer.children) {
    if (node === origin || node.field.name !== f.name) continue;
    syncField(node, src);
  }
}

function syncField(node, src) {
  const f = node.field;
  const input = node.querySelector('input, textarea, select');
  const v = fieldValue(src, f);
  if (f.kind === 'checkbox') input.checked = v !== 'Off' && v !== '';
  else if (f.kind === 'radio') input.checked = v === f.buttonValue;
  else if (input.value !== v) input.value = v;
  if (f.type !== 'Btn') {
    const bad = unsupportedChars(String(v)).length > 0;
    node.classList.toggle('invalid', bad);
    input.setAttribute('aria-invalid', String(bad));
  }
}

function makeField(src, f) {
  const node = document.createElement(f.kind === 'checkbox' || f.kind === 'radio' ? 'label' : 'div');
  node.className = `form-field ff-${f.kind}`;
  node.field = f;
  let input;
  if (f.kind === 'textarea') {
    input = document.createElement('textarea');
  } else if (f.kind === 'choice') {
    input = document.createElement('select');
    const values = f.options.map((o) => o.exportValue);
    if (!values.includes(fieldValue(src, f))) input.append(new Option('', ''));
    for (const o of f.options) input.append(new Option(o.displayValue ?? o.exportValue, o.exportValue));
  } else {
    input = document.createElement('input');
    input.type = f.kind;
    if (f.kind === 'radio') input.name = `ff-${src.id}-${f.name}`;
  }
  if (f.kind === 'text' || f.kind === 'textarea') {
    if (f.maxLen) input.maxLength = f.maxLen;
    input.readOnly = f.readOnly;
    input.spellcheck = false;
    input.autocomplete = 'off';
  } else {
    input.disabled = f.readOnly;
  }
  node.classList.toggle('readonly', f.readOnly);
  input.setAttribute('aria-label', t('form.fieldAria', { name: f.label }));
  const onChange = () => {
    let v;
    if (f.kind === 'checkbox') v = input.checked ? (f.exportValue || 'Yes') : 'Off';
    else if (f.kind === 'radio') v = f.buttonValue;
    else v = input.value;
    setFieldValue(src, f, v, node);
    syncField(node, src);
  };
  input.addEventListener(f.kind === 'text' || f.kind === 'textarea' ? 'input' : 'change', onChange);
  node.append(input);
  syncField(node, src);
  return node;
}

function layoutField(node) {
  const f = node.field;
  node.style.left = `${f.x * viewScale}px`;
  node.style.top = `${f.y * viewScale}px`;
  node.style.width = `${f.w * viewScale}px`;
  node.style.height = `${f.h * viewScale}px`;
  // Auto size (0) or a size too big for the box: fit the box like PDF readers do.
  const auto = f.kind === 'textarea' ? Math.min(12, f.h * 0.6) : f.h * 0.65;
  const size = f.fontSize && f.fontSize <= f.h * 0.9 ? f.fontSize : auto;
  node.style.fontSize = `${size * viewScale}px`;
}

function renderFormFields(page) {
  const layer = el.formLayer;
  const src = state.sources.get(page.srcId);
  if (layer.dataset.pageId !== page.id) {
    layer.replaceChildren(...(page.fields || []).map((f) => makeField(src, f)));
    layer.dataset.pageId = page.id;
  }
  for (const node of layer.children) layoutField(node);
  layer.inert = !isEditing();
}

/** Write the values typed in the app into the source form (pdf-lib), before copying its pages. */
function fillSourceForm(doc, src, flatten) {
  const form = doc.getForm(); // also drops any XFA part, so readers show the AcroForm values
  const font = doc.embedStandardFont(StandardFonts.Helvetica);
  for (const [name, value] of src.values) {
    let field;
    try { field = form.getField(name); } catch { continue; }
    if (field instanceof PDFTextField) {
      const bad = unsupportedChars(value);
      if (bad.length) throw new AppError('error.unsupportedCharsField', { name, chars: bad.join(' ') });
      field.setText(value || undefined);
    } else if (field instanceof PDFCheckBox) {
      if (value && value !== 'Off') field.check(); else field.uncheck();
    } else if (field instanceof PDFRadioGroup) {
      if (value && value !== 'Off') field.select(value); else field.clear();
    } else if (field instanceof PDFDropdown || field instanceof PDFOptionList) {
      if (value) field.select(value); else field.clear();
    }
  }
  try {
    if (flatten) form.flatten({ updateFieldAppearances: true });
    else form.updateFieldAppearances(font);
  } catch (err) {
    throw new AppError('error.formFailed', { name: src.name }, err);
  }
  // Widget /P back-pointers would drag pages that are not exported into the copy.
  for (const p of doc.getPages()) {
    const annots = p.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) annots.lookupMaybe(i, PDFDict)?.delete(PDFName.of('P'));
  }
}

/**
 * Keep the copy fillable: register the root fields of the exported widgets in a new AcroForm,
 * dropping widgets of removed pages and renaming fields whose names collide between merged files.
 */
function rebuildAcroForm(out, formDocs) {
  const ctx = out.context;
  const kept = new Set();
  for (const p of out.getPages()) {
    const annots = p.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      const ref = annots.get(i);
      const dict = ctx.lookupMaybe(ref, PDFDict);
      if (dict?.get(PDFName.of('Subtype'))?.toString() === '/Widget') kept.add(ref.toString());
    }
  }
  if (!kept.size) return;
  const roots = new Map();
  for (const p of out.getPages()) {
    const annots = p.node.Annots();
    if (!annots) continue;
    for (let i = 0; i < annots.size(); i++) {
      let ref = annots.get(i);
      if (!kept.has(ref.toString())) continue;
      let dict = ctx.lookup(ref, PDFDict);
      while (dict.get(PDFName.of('Parent'))) {
        ref = dict.get(PDFName.of('Parent'));
        dict = ctx.lookup(ref, PDFDict);
      }
      roots.set(ref.toString(), ref);
    }
  }
  const prune = (dict) => {
    const kids = dict.lookupMaybe(PDFName.of('Kids'), PDFArray);
    if (!kids) return true;
    const keep = [];
    for (let i = 0; i < kids.size(); i++) {
      const ref = kids.get(i);
      const kid = ctx.lookupMaybe(ref, PDFDict);
      if (!kid) continue;
      const isWidget = kid.get(PDFName.of('Subtype'))?.toString() === '/Widget';
      if (isWidget ? kept.has(ref.toString()) : prune(kid)) keep.push(ref);
    }
    dict.set(PDFName.of('Kids'), ctx.obj(keep));
    return keep.length > 0;
  };
  const names = new Map();
  const fields = [];
  for (const ref of roots.values()) {
    const dict = ctx.lookup(ref, PDFDict);
    prune(dict);
    const title = dict.lookupMaybe(PDFName.of('T'), PDFString, PDFHexString)?.decodeText() ?? '';
    const n = (names.get(title) || 0) + 1;
    names.set(title, n);
    if (n > 1) dict.set(PDFName.of('T'), PDFHexString.fromText(`${title} (${n})`));
    fields.push(ref);
  }
  const acro = ctx.obj({ Fields: fields });
  // Default appearance and resources of the first source form, for fields relying on them.
  const first = formDocs[0]?.catalog.lookupMaybe(PDFName.of('AcroForm'), PDFDict);
  if (first) {
    const copier = PDFObjectCopier.for(formDocs[0].context, ctx);
    for (const key of ['DA', 'DR', 'Q']) {
      const v = first.get(PDFName.of(key));
      if (v) acro.set(PDFName.of(key), copier.copy(v));
    }
  }
  out.catalog.set(PDFName.of('AcroForm'), ctx.register(acro));
}

/**
 * Save options: form handling (only when the copy has a form) and optional password protection.
 * Resolves to { flatten, password } or null if cancelled. Password fields are emptied on close.
 */
function saveOptionsDialog({ hasForm }) {
  return new Promise((resolve) => {
    const d = el.dlgSave;
    el.saveFormOptions.hidden = !hasForm;
    el.saveProtectOn.checked = false;
    el.saveProtectFields.hidden = true;
    clearSavePasswords();
    const onClose = () => {
      d.removeEventListener('close', onClose);
      const password = el.saveProtectOn.checked ? el.savePw.value : null;
      clearSavePasswords();
      if (d.returnValue !== 'save') return resolve(null);
      resolve({ flatten: hasForm && el.saveFormFlatten.checked, password });
    };
    d.returnValue = '';
    d.addEventListener('close', onClose);
    d.showModal();
  });
}

function clearSavePasswords() {
  el.savePw.value = '';
  el.savePw2.value = '';
  el.savePwError.hidden = true;
  el.savePwShow.checked = false;
  el.savePw.type = el.savePw2.type = 'password';
}

el.saveProtectOn.addEventListener('change', () => {
  el.saveProtectFields.hidden = !el.saveProtectOn.checked;
  if (el.saveProtectOn.checked) el.savePw.focus();
});
el.savePwShow.addEventListener('change', () => {
  el.savePw.type = el.savePw2.type = el.savePwShow.checked ? 'text' : 'password';
});
el.passwordShow.addEventListener('change', () => {
  el.passwordInput.type = el.passwordShow.checked ? 'text' : 'password';
});
el.saveForm.addEventListener('submit', (e) => {
  if (e.submitter?.value !== 'save' || !el.saveProtectOn.checked) return;
  let error = null;
  if (!el.savePw.value) error = 'save.protect.errorEmpty';
  else if (el.savePw.value !== el.savePw2.value) error = 'save.protect.errorMismatch';
  if (!error) return;
  e.preventDefault();
  el.savePwError.textContent = t(error);
  el.savePwError.hidden = false;
  (error === 'save.protect.errorEmpty' ? el.savePw : el.savePw2).focus();
});

// ---------------------------------------------------------------------------
// Export: new PDF assembled from untouched source bytes; annotations flattened here only
// ---------------------------------------------------------------------------

async function exportPdf() {
  if (!state.pages.length) return;
  for (const page of state.pages) {
    for (const a of page.annots) {
      if (a.type === 'image') continue;
      const bad = unsupportedChars(a.text);
      if (bad.length) {
        showError('error.unsupportedChars', { chars: bad.join(' '), n: state.pages.indexOf(page) + 1 });
        return;
      }
    }
  }
  const hasForm = state.pages.some((p) => state.sources.get(p.srcId).form.fields);
  const options = await saveOptionsDialog({ hasForm });
  if (!options) return;
  busy('busy.saving');
  try {
    const out = await PDFDocument.create();
    const formDocs = [];
    const fonts = new Map();
    const fontFor = async (a) => {
      const name = a.bold
        ? (a.italic ? StandardFonts.HelveticaBoldOblique : StandardFonts.HelveticaBold)
        : (a.italic ? StandardFonts.HelveticaOblique : StandardFonts.Helvetica);
      if (!fonts.has(name)) fonts.set(name, await out.embedFont(name));
      return fonts.get(name);
    };
    const embedded = new Map();
    // Copy each source's pages once (shared resources stay shared), then add them in display order.
    const copied = new Map();
    for (const src of state.sources.values()) {
      const indices = state.pages.filter((p) => p.srcId === src.id).map((p) => p.srcIndex);
      if (!indices.length) continue;
      let doc;
      try {
        doc = await PDFDocument.load(src.bytes.slice(), { ignoreEncryption: true, updateMetadata: false });
      } catch (err) {
        throw new AppError('error.exportSource', { name: src.name }, err);
      }
      if (src.form.fields) {
        fillSourceForm(doc, src, options.flatten);
        if (!options.flatten) formDocs.push(doc);
      }
      const pages = await out.copyPages(doc, indices);
      indices.forEach((idx, i) => copied.set(`${src.id}:${idx}`, pages[i]));
    }
    for (const page of state.pages) {
      const p = out.addPage(copied.get(`${page.srcId}:${page.srcIndex}`));
      if (!page.annots.length && !page.hiddenImages?.size) continue;
      const rotation = normalizeRotation(p.getRotation().angle);
      const box = p.getCropBox();
      const originals = page.hiddenImages?.size ? hideXObjects(out, p, page.hiddenImages) : null;
      for (const a of page.annots) {
        if (a.pdfImage && !a.pdfImage.changed) continue; // only selected: the page keeps it as is
        if (a.pdfImage && !a.pdfImage.replaced) {
          // Same image object, painted at the new place and size.
          const ref = originals?.get(a.pdfImage.name);
          if (!ref) continue;
          const c1 = visualToPdf(a.x, a.y, rotation, box);
          const c2 = visualToPdf(a.x + a.w, a.y + a.h, rotation, box);
          const to = { x0: Math.min(c1.x, c2.x), y0: Math.min(c1.y, c2.y), x1: Math.max(c1.x, c2.x), y1: Math.max(c1.y, c2.y) };
          const m = movedMatrix(a.pdfImage.ctm, a.pdfImage.user, to);
          const key = p.node.newXObject('PdfImage', ref);
          p.pushOperators(pushGraphicsState(), concatTransformationMatrix(...m), drawObject(key), popGraphicsState());
        } else if (a.type === 'image') {
          let image = embedded.get(a.imageId);
          if (!image) {
            image = await out.embedPng(state.images.get(a.imageId).bytes);
            embedded.set(a.imageId, image);
          }
          const at = visualToPdf(a.x, a.y + a.h, rotation, box);
          p.drawImage(image, { x: at.x, y: at.y, width: a.w, height: a.h, rotate: degrees(rotation) });
        } else {
          // Same layout as on screen: line height 1.2, lines aligned inside the widest one.
          const font = await fontFor(a);
          const lines = a.text.split('\n');
          const widths = lines.map((line) => font.widthOfTextAtSize(line, a.fontSize));
          const block = Math.max(...widths);
          const shift = { left: 0, center: 0.5, right: 1 }[a.align] ?? 0;
          const color = hexColor(a.color);
          lines.forEach((line, i) => {
            if (!line) return;
            const at = visualToPdf(a.x + (block - widths[i]) * shift, a.y + a.fontSize * (baselineRatio + 1.2 * i), rotation, box);
            p.drawText(line, { x: at.x, y: at.y, size: a.fontSize, font, color, rotate: degrees(rotation) });
          });
        }
      }
    }
    if (formDocs.length) rebuildAcroForm(out, formDocs);
    out.setProducer('pdf-editor');
    out.setModificationDate(new Date());
    // AES-256 (PDF 2.0, V5/R6). The password only lives in this call.
    if (options.password) out.encrypt({ userPassword: options.password, ownerPassword: options.password });
    const bytes = await out.save();
    const name = `${state.baseName}${t('file.suffix')}.pdf`;
    await deliver(bytes, name);
    state.dirty = false;
  } catch (err) {
    reportError(err instanceof AppError ? err : new AppError('error.exportFailed', {}, err));
  } finally {
    busy(null);
  }
}

function hexColor(hex = '#000000') {
  const n = parseInt(hex.slice(1), 16) || 0;
  return rgb(((n >> 16) & 255) / 255, ((n >> 8) & 255) / 255, (n & 255) / 255);
}

async function deliver(bytes, name) {
  const file = new File([bytes], name, { type: 'application/pdf' });
  const coarse = matchMedia('(pointer: coarse)').matches;
  if (coarse && navigator.canShare?.({ files: [file] })) {
    try {
      await navigator.share({ files: [file], title: name });
      toast(t('toast.shared', { name }));
      return;
    } catch (err) {
      if (err?.name === 'AbortError') return;
      console.warn('share failed, falling back to download', err);
    }
  }
  const url = URL.createObjectURL(file);
  const a = document.createElement('a');
  a.href = url;
  a.download = name;
  a.rel = 'noopener';
  document.body.append(a);
  a.click();
  a.remove();
  setTimeout(() => URL.revokeObjectURL(url), 60_000);
  toast(t('toast.saved', { name }));
}

// ---------------------------------------------------------------------------
// Signature: draw or import, remembered in IndexedDB
// ---------------------------------------------------------------------------
const DB_NAME = 'pdf-editor';
const STORE = 'kv';
const SIGN_KEY = 'signature';

function idb() {
  return new Promise((resolve, reject) => {
    const req = indexedDB.open(DB_NAME, 1);
    req.onupgradeneeded = () => req.result.createObjectStore(STORE);
    req.onsuccess = () => resolve(req.result);
    req.onerror = () => reject(req.error);
  });
}
async function idbOp(mode, fn) {
  const db = await idb();
  try {
    return await new Promise((resolve, reject) => {
      const tx = db.transaction(STORE, mode);
      const req = fn(tx.objectStore(STORE));
      tx.oncomplete = () => resolve(req?.result);
      tx.onerror = () => reject(tx.error);
      tx.onabort = () => reject(tx.error);
    });
  } finally {
    db.close();
  }
}
const loadSavedSignature = () => idbOp('readonly', (s) => s.get(SIGN_KEY)).catch(() => null);
const saveSignature = (rec) => idbOp('readwrite', (s) => s.put(rec, SIGN_KEY));
const forgetSignature = () => idbOp('readwrite', (s) => s.delete(SIGN_KEY));

const pad = { ctx: null, drawing: false, strokes: 0, last: null, dpr: 1 };
let importedSignature = null; // { bytes, width, height }
let savedSignature = null;
let savedSignatureUrl = null;

function setupPad() {
  const c = el.signPad;
  const r = c.getBoundingClientRect();
  pad.dpr = Math.min(window.devicePixelRatio || 1, 3);
  c.width = Math.max(1, Math.round(r.width * pad.dpr));
  c.height = Math.max(1, Math.round(r.height * pad.dpr));
  pad.ctx = c.getContext('2d');
  pad.ctx.lineCap = 'round';
  pad.ctx.lineJoin = 'round';
  pad.ctx.strokeStyle = '#111';
  pad.strokes = 0;
}

function padPoint(e) {
  const r = el.signPad.getBoundingClientRect();
  return { x: (e.clientX - r.left) * pad.dpr, y: (e.clientY - r.top) * pad.dpr, p: e.pressure || 0.5 };
}

el.signPad.addEventListener('pointerdown', (e) => {
  if (e.button !== 0) return;
  e.preventDefault();
  el.signPad.setPointerCapture(e.pointerId);
  pad.drawing = true;
  pad.last = padPoint(e);
  pad.ctx.beginPath();
  pad.ctx.fillStyle = '#111';
  pad.ctx.arc(pad.last.x, pad.last.y, 1.2 * pad.dpr, 0, Math.PI * 2);
  pad.ctx.fill();
  pad.strokes++;
});
el.signPad.addEventListener('pointermove', (e) => {
  if (!pad.drawing) return;
  const events = e.getCoalescedEvents?.() || [e];
  for (const ev of events) {
    const pt = padPoint(ev);
    const pressure = ev.pointerType === 'pen' ? pt.p : 0.5;
    pad.ctx.lineWidth = (1.2 + pressure * 2.4) * pad.dpr;
    pad.ctx.beginPath();
    pad.ctx.moveTo(pad.last.x, pad.last.y);
    const mx = (pad.last.x + pt.x) / 2;
    const my = (pad.last.y + pt.y) / 2;
    pad.ctx.quadraticCurveTo(pad.last.x, pad.last.y, mx, my);
    pad.ctx.lineTo(pt.x, pt.y);
    pad.ctx.stroke();
    pad.last = pt;
  }
});
for (const type of ['pointerup', 'pointercancel', 'pointerleave']) {
  el.signPad.addEventListener(type, () => { pad.drawing = false; });
}

/** Crop a canvas to its non-transparent pixels; returns a new canvas or null if empty. */
function trimCanvas(src) {
  const { width, height } = src;
  const data = src.getContext('2d').getImageData(0, 0, width, height).data;
  let x0 = width; let y0 = height; let x1 = -1; let y1 = -1;
  for (let y = 0; y < height; y++) {
    for (let x = 0; x < width; x++) {
      if (data[(y * width + x) * 4 + 3] > 8) {
        if (x < x0) x0 = x; if (x > x1) x1 = x;
        if (y < y0) y0 = y; if (y > y1) y1 = y;
      }
    }
  }
  if (x1 < 0) return null;
  const m = 4;
  x0 = Math.max(0, x0 - m); y0 = Math.max(0, y0 - m);
  x1 = Math.min(width - 1, x1 + m); y1 = Math.min(height - 1, y1 + m);
  const out = document.createElement('canvas');
  out.width = x1 - x0 + 1;
  out.height = y1 - y0 + 1;
  out.getContext('2d').drawImage(src, x0, y0, out.width, out.height, 0, 0, out.width, out.height);
  return out;
}

async function canvasToPng(canvas) {
  const blob = await new Promise((r) => canvas.toBlob(r, 'image/png'));
  return new Uint8Array(await blob.arrayBuffer());
}

/** Decode a PNG/JPEG (EXIF orientation applied), downscale, re-encode as PNG (drops metadata). */
async function normalizeImage(file) {
  const head = new Uint8Array(await file.slice(0, 4).arrayBuffer());
  const png = head[0] === 0x89 && head[1] === 0x50 && head[2] === 0x4e && head[3] === 0x47;
  const jpg = head[0] === 0xff && head[1] === 0xd8 && head[2] === 0xff;
  if (!png && !jpg) throw new AppError('error.imageType');
  let bmp;
  try {
    bmp = await createImageBitmap(file);
  } catch (err) {
    throw new AppError('error.imageDecode', {}, err);
  }
  const max = 1600;
  const k = Math.min(1, max / Math.max(bmp.width, bmp.height));
  const c = document.createElement('canvas');
  c.width = Math.max(1, Math.round(bmp.width * k));
  c.height = Math.max(1, Math.round(bmp.height * k));
  c.getContext('2d').drawImage(bmp, 0, 0, c.width, c.height);
  bmp.close();
  const bytes = await canvasToPng(c);
  const out = { bytes, width: c.width, height: c.height };
  c.width = c.height = 0;
  return out;
}

function registerImage({ bytes, width, height }) {
  const id = uid('img');
  const url = URL.createObjectURL(new Blob([bytes], { type: 'image/png' }));
  state.images.set(id, { bytes, width, height, url });
  return id;
}

function selectTab(which) {
  const draw = which === 'draw';
  el.tabDraw.setAttribute('aria-selected', String(draw));
  el.tabImport.setAttribute('aria-selected', String(!draw));
  el.panelDraw.hidden = !draw;
  el.panelImport.hidden = draw;
  if (draw) requestAnimationFrame(setupPad);
}

async function refreshSavedSignature() {
  savedSignature = await loadSavedSignature();
  if (savedSignatureUrl) URL.revokeObjectURL(savedSignatureUrl);
  savedSignatureUrl = null;
  el.savedSign.hidden = !savedSignature;
  if (savedSignature) {
    savedSignatureUrl = URL.createObjectURL(new Blob([savedSignature.bytes], { type: 'image/png' }));
    el.savedSignImg.src = savedSignatureUrl;
  } else {
    el.savedSignImg.removeAttribute('src');
  }
}

async function openSignatureDialog() {
  importedSignature = null;
  el.signImportPreview.replaceChildren();
  el.dlgSign.showModal();
  selectTab('draw');
  await refreshSavedSignature();
}

async function applySignature() {
  let sig = null;
  if (!el.panelImport.hidden) {
    sig = importedSignature;
    if (!sig) { showError('error.noImage'); return; }
  } else {
    const trimmed = pad.strokes ? trimCanvas(el.signPad) : null;
    if (!trimmed) { showError('error.emptySignature'); return; }
    sig = { bytes: await canvasToPng(trimmed), width: trimmed.width, height: trimmed.height };
  }
  if (el.signRemember.checked) {
    try {
      await saveSignature({ bytes: sig.bytes, width: sig.width, height: sig.height, savedAt: Date.now() });
    } catch (err) {
      console.warn(err);
      showError('error.signatureStore');
    }
  }
  el.dlgSign.close();
  addImageAnnot(registerImage(sig));
}

el.tabDraw.addEventListener('click', () => selectTab('draw'));
el.tabImport.addEventListener('click', () => selectTab('import'));
el.btnSignClear.addEventListener('click', setupPad);
el.btnSignPick.addEventListener('click', () => el.fileSign.click());
el.fileSign.addEventListener('change', async () => {
  const file = el.fileSign.files[0];
  el.fileSign.value = '';
  if (!file) return;
  try {
    importedSignature = await normalizeImage(file);
    const img = new Image();
    img.alt = t('sign.previewAlt');
    img.src = URL.createObjectURL(new Blob([importedSignature.bytes], { type: 'image/png' }));
    el.signImportPreview.replaceChildren(img);
  } catch (err) {
    reportError(err);
  }
});
el.btnSignCancel.addEventListener('click', () => el.dlgSign.close());
el.btnSignApply.addEventListener('click', () => applySignature().catch(reportError));
el.btnSignUseSaved.addEventListener('click', () => {
  if (!savedSignature) return;
  el.dlgSign.close();
  addImageAnnot(registerImage({ ...savedSignature, bytes: new Uint8Array(savedSignature.bytes) }));
});
el.btnSignForget.addEventListener('click', async () => {
  const ok = await confirmDialog({
    title: t('confirm.forgetSignature.title'),
    message: t('confirm.forgetSignature.message'),
    ok: t('confirm.forgetSignature.ok'),
    danger: true,
  });
  if (!ok) return;
  try {
    await forgetSignature();
    toast(t('toast.signatureForgotten'));
  } catch (err) {
    console.warn(err);
    showError('error.signatureStore');
  }
  await refreshSavedSignature();
});

// ---------------------------------------------------------------------------
// Wiring
// ---------------------------------------------------------------------------
el.btnOpen.addEventListener('click', () => el.fileOpen.click());
el.btnOpenEmpty.addEventListener('click', () => el.fileOpen.click());
el.btnAdd.addEventListener('click', () => el.fileAdd.click());
el.fileOpen.addEventListener('change', () => {
  const files = [...el.fileOpen.files];
  el.fileOpen.value = '';
  openFiles(files, { append: false }).catch(reportError);
});
el.fileAdd.addEventListener('change', () => {
  const files = [...el.fileAdd.files];
  el.fileAdd.value = '';
  openFiles(files, { append: true }).catch(reportError);
});
el.btnSave.addEventListener('click', () => { select(null); exportPdf(); });
el.btnMode.addEventListener('click', () => setMode(isEditing() ? 'read' : 'edit'));
el.btnText.addEventListener('click', addText);
el.btnDate.addEventListener('click', addDate);
el.btnSign.addEventListener('click', () => openSignatureDialog().catch(reportError));
el.btnDeletePage.addEventListener('click', () => deleteCurrentPage().catch(reportError));
el.btnMoveLeft.addEventListener('click', () => { movePage(state.current, state.current - 1); renderCurrent(); });
el.btnMoveRight.addEventListener('click', () => { movePage(state.current, state.current + 1); renderCurrent(); });
onPress(el.btnSizeDown, () => changeFontSize(-2));
onPress(el.btnSizeUp, () => changeFontSize(2));
onPress(el.btnBold, () => applyFormat((a) => ({ bold: !a.bold })));
onPress(el.btnItalic, () => applyFormat((a) => ({ italic: !a.italic })));
onPress(el.btnAnnotDelete, deleteSelected);
onPress(el.btnAnnotDone, () => select(null));
onPress(el.btnFormatDone, () => select(null));
el.btnAnnotReplace.addEventListener('click', () => el.fileImage.click());
el.fileImage.addEventListener('change', () => {
  const file = el.fileImage.files[0];
  el.fileImage.value = '';
  if (file) replaceSelectedImage(file).catch(reportError);
});

// The contextual bar follows its object.
el.stage.addEventListener('scroll', () => requestAnimationFrame(() => { positionCtxbar(); updatePageScroll(); }), { passive: true });
el.btnAnnotEdit.addEventListener('click', () => startEditing(findAnnot(state.selected))); // click: iOS opens the keyboard
el.stage.addEventListener('pointerdown', (e) => { if (!e.target.closest('.annot')) select(null); });

document.addEventListener('keydown', (e) => {
  if (e.target.closest('input, select, textarea, dialog, [contenteditable]')) return;
  if (state.selected) {
    if (e.key === 'Escape') select(null);
    return;
  }
  if (!state.pages.length) return;
  if (e.key === 'PageDown') { e.preventDefault(); goTo(state.current + 1); }
  if (e.key === 'PageUp') { e.preventDefault(); goTo(state.current - 1); }
  if (e.key === 'Home' && e.ctrlKey) { e.preventDefault(); goTo(0); }
  if (e.key === 'End' && e.ctrlKey) { e.preventDefault(); goTo(state.pages.length - 1); }
});

// ---------------------------------------------------------------------------
// Collapsible panels (state remembered on the device) and full screen
// ---------------------------------------------------------------------------
const UI_KEY = 'pdf-editor.ui';
const panels = { thumbs: true, tools: true, format: true };
try { Object.assign(panels, JSON.parse(localStorage.getItem(UI_KEY) || '{}')); } catch { /* defaults */ }

function applyPanels() {
  const body = document.body.classList;
  body.toggle('thumbs-collapsed', !panels.thumbs);
  body.toggle('tools-collapsed', !panels.tools);
  body.toggle('format-collapsed', !panels.format);
  el.btnThumbs.setAttribute('aria-expanded', String(panels.thumbs));
  el.btnThumbs.setAttribute('aria-label', t(panels.thumbs ? 'panel.thumbsHide' : 'panel.thumbsShow'));
  el.btnThumbs.title = el.btnThumbs.getAttribute('aria-label');
  el.btnToolsCollapse.setAttribute('aria-expanded', String(panels.tools));
  el.btnToolsExpand.setAttribute('aria-expanded', String(panels.tools));
  document.dispatchEvent(new CustomEvent('panelschange'));
}

function setPanel(name, open) {
  panels[name] = open;
  try { localStorage.setItem(UI_KEY, JSON.stringify(panels)); } catch { /* private mode */ }
  applyPanels();
}

el.btnThumbs.addEventListener('click', () => setPanel('thumbs', !panels.thumbs));
el.btnToolsCollapse.addEventListener('click', () => { setPanel('tools', false); el.btnToolsExpand.focus({ preventScroll: true }); });
el.btnToolsExpand.addEventListener('click', () => { setPanel('tools', true); el.btnToolsCollapse.focus({ preventScroll: true }); });

// Full screen: Fullscreen API where available (Android, iPad, desktop); elsewhere (iPhone) the
// interface is simply hidden. In both cases only a small floating button remains to leave.
const fsElement = () => document.fullscreenElement || document.webkitFullscreenElement;
async function enterFullscreen() {
  document.body.classList.add('ui-hidden');
  const root = document.documentElement;
  const request = root.requestFullscreen || root.webkitRequestFullscreen;
  if (request) {
    try { await request.call(root, { navigationUI: 'hide' }); } catch { /* not allowed: UI stays hidden */ }
  }
  el.btnExitFullscreen.focus({ preventScroll: true });
}
async function exitFullscreen() {
  document.body.classList.remove('ui-hidden');
  if (fsElement()) {
    const exit = document.exitFullscreen || document.webkitExitFullscreen;
    try { await exit.call(document); } catch { /* already left */ }
  }
  el.btnFullscreen.focus({ preventScroll: true });
}
const onFsChange = () => { if (!fsElement()) document.body.classList.remove('ui-hidden'); };
document.addEventListener('fullscreenchange', onFsChange);
document.addEventListener('webkitfullscreenchange', onFsChange);
el.btnFullscreen.addEventListener('click', enterFullscreen);
el.btnExitFullscreen.addEventListener('click', exitFullscreen);
document.addEventListener('keydown', (e) => {
  if (e.key === 'Escape' && document.body.classList.contains('ui-hidden') && !fsElement()) exitFullscreen();
});

// Custom pop-up menus (no native <select>): toggled by a button with aria-expanded.
function setupMenu(button, menu) {
  const close = () => { menu.hidden = true; button.setAttribute('aria-expanded', 'false'); };
  button.setAttribute('aria-haspopup', 'true');
  button.setAttribute('aria-expanded', 'false');
  onPress(button, () => {
    const open = menu.hidden;
    for (const m of document.querySelectorAll('.menu')) if (m !== menu) m.hidden = true;
    menu.hidden = !open;
    button.setAttribute('aria-expanded', String(open));
  });
  document.addEventListener('pointerdown', (e) => {
    if (!menu.hidden && !menu.contains(e.target) && !button.contains(e.target)) close();
  });
  document.addEventListener('keydown', (e) => { if (e.key === 'Escape' && !menu.hidden) { close(); button.focus(); } });
  return close;
}

/**
 * Activate on press without stealing focus: pointerdown/mousedown are cancelled so a text being
 * edited keeps the focus (and the virtual keyboard stays open). Keyboard activation still uses click.
 */
function onPress(button, fn) {
  let pressed = false;
  const keep = (e) => { e.preventDefault(); };
  button.addEventListener('pointerdown', (e) => { if (e.button === 0) { keep(e); pressed = true; } });
  button.addEventListener('mousedown', keep);
  button.addEventListener('pointerup', (e) => {
    if (!pressed) return;
    pressed = false;
    const r = button.getBoundingClientRect();
    if (e.clientX < r.left || e.clientX > r.right || e.clientY < r.top || e.clientY > r.bottom) return;
    if (button.disabled) return;
    e.preventDefault();
    swallowGhostClick(e.clientX, e.clientY);
    fn(e);
  });
  button.addEventListener('pointercancel', () => { pressed = false; });
  button.addEventListener('click', (e) => {
    // Pointer activations were handled on pointerup; only keyboard clicks (detail 0) remain.
    if (e.detail === 0 && !button.disabled) fn(e);
  });
}

/**
 * The browser still sends a click after pointerup. When the action hid the pressed control (a menu
 * item), that click would land on whatever lies underneath (a thumbnail, the page): swallow it.
 */
function swallowGhostClick(x, y) {
  const stop = (e) => {
    if (Math.hypot(e.clientX - x, e.clientY - y) > 24) return; // a real tap elsewhere
    e.preventDefault();
    e.stopPropagation();
    document.removeEventListener('click', stop, { capture: true });
  };
  document.addEventListener('click', stop, { capture: true });
  setTimeout(() => document.removeEventListener('click', stop, { capture: true }), 400);
}

const closeZoomMenu = setupMenu(el.btnZoom, el.zoomMenu);
const formatMenus = [setupMenu(el.btnColor, el.colorMenu), setupMenu(el.btnAlign, el.alignMenu)];
function closeFormatMenus() { for (const close of formatMenus) close(); }
// Format menus are built on 'langchange' (fired once the dictionaries are loaded).
onPress(el.btnZoomIn, () => zoomBy(ZOOM_STEP));
onPress(el.btnZoomOut, () => zoomBy(1 / ZOOM_STEP));
onPress(el.btnZoomWidth, () => { setZoom({ mode: 'width' }); closeZoomMenu(); });
onPress(el.btnZoomPage, () => { setZoom({ mode: 'page' }); closeZoomMenu(); });

// Desktop drag & drop of files
let dragDepth = 0;
const hasFiles = (e) => [...(e.dataTransfer?.types || [])].includes('Files');
window.addEventListener('dragenter', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth++;
  el.dropOverlay.hidden = false;
});
window.addEventListener('dragover', (e) => { if (hasFiles(e)) { e.preventDefault(); e.dataTransfer.dropEffect = 'copy'; } });
window.addEventListener('dragleave', (e) => {
  if (!hasFiles(e)) return;
  dragDepth = Math.max(0, dragDepth - 1);
  if (!dragDepth) el.dropOverlay.hidden = true;
});
window.addEventListener('drop', (e) => {
  if (!hasFiles(e)) return;
  e.preventDefault();
  dragDepth = 0;
  el.dropOverlay.hidden = true;
  const files = [...e.dataTransfer.files].filter((f) => /\.pdf$/i.test(f.name) || f.type === 'application/pdf');
  if (!files.length) { showError('error.dropNoPdf'); return; }
  openFiles(files, { append: state.pages.length > 0 }).catch(reportError);
});

window.addEventListener('beforeunload', (e) => {
  if (state.dirty && state.pages.length) { e.preventDefault(); e.returnValue = ''; }
});

// Language
el.langSelect.addEventListener('change', async () => {
  await setLanguage(el.langSelect.value);
});
document.addEventListener('langchange', () => {
  el.langSelect.value = getLanguage();
  applyPanels();
  buildFormatMenus();
  el.btnMode.setAttribute('aria-label', t(isEditing() ? 'mode.read.aria' : 'mode.edit.aria'));
  if (state.pages.length) {
    updatePager();
    for (const node of el.annotLayer.children) {
      const a = findAnnot(node.dataset.annotId);
      if (a) node.setAttribute('aria-label', annotAria(a));
    }
    el.pageCanvas.setAttribute('aria-label', t('page.canvasAria', { n: state.current + 1 }));
    updateSelectionUI();
  }
});

// Service worker: precaches the whole app; updates are applied only when the user agrees.
function setupServiceWorker() {
  if (!('serviceWorker' in navigator)) return;
  // Reload only when the user accepted an update. The first install also fires
  // controllerchange (clients.claim) and must not reload: it would drop the open document.
  let updateAccepted = false;
  let reloading = false;
  navigator.serviceWorker.addEventListener('controllerchange', () => {
    if (!updateAccepted || reloading) return;
    reloading = true;
    location.reload();
  });
  const offerUpdate = (worker) => {
    toast(t('update.available'), {
      action: t('update.reload'),
      duration: 0,
      onAction: async () => {
        if (state.dirty && state.pages.length) {
          const ok = await confirmDialog({
            title: t('confirm.update.title'),
            message: t('confirm.update.message'),
            ok: t('update.reload'),
          });
          if (!ok) return;
        }
        updateAccepted = true;
        worker.postMessage({ type: 'SKIP_WAITING' });
      },
    });
  };
  navigator.serviceWorker.register('service-worker.js', { scope: './' }).then((reg) => {
    if (reg.waiting && navigator.serviceWorker.controller) offerUpdate(reg.waiting);
    reg.addEventListener('updatefound', () => {
      const w = reg.installing;
      w?.addEventListener('statechange', () => {
        if (w.state === 'installed' && navigator.serviceWorker.controller) offerUpdate(w);
      });
    });
  }).catch((err) => console.warn('SW registration failed', err));
}

// ---------------------------------------------------------------------------
// Opening from the system: "Open with" (file handler, desktop) and "Share" (share target, Android).
// The files stay on the device: the share target is answered by the service worker.
// ---------------------------------------------------------------------------
async function takeSharedFiles() {
  const url = new URL(location.href);
  if (!url.searchParams.has('share-target')) return [];
  url.searchParams.delete('share-target');
  history.replaceState(null, '', url.pathname + url.search + url.hash);
  if (!('caches' in window)) return [];
  const cache = await caches.open('pdf-editor-share');
  const files = [];
  for (const req of await cache.keys()) {
    const res = await cache.match(req);
    await cache.delete(req);
    if (!res) continue;
    let name = 'document.pdf'; // i18n-ignore: fallback file name
    try { name = decodeURIComponent(res.headers.get('X-File-Name') || name); } catch { /* keep the fallback */ }
    files.push(new File([await res.blob()], name, { type: res.headers.get('Content-Type') || 'application/pdf' }));
  }
  return files;
}

function setupLaunchHandlers() {
  if ('launchQueue' in window) {
    window.launchQueue.setConsumer(async (params) => {
      if (!params.files?.length) return;
      const files = await Promise.all(params.files.map((h) => h.getFile()));
      await openFiles(files, { append: false });
    });
  }
  takeSharedFiles().then((files) => openFiles(files, { append: false })).catch(reportError);
}

async function init() {
  setupObservers();
  await setLanguage(detectLanguage());
  el.langSelect.value = getLanguage();
  measureBaseline();
  applyTranslations();
  applyPanels();
  setupServiceWorker();
  setupLaunchHandlers();
  document.body.classList.add('ready');
}

init().catch((err) => {
  console.error(err);
  document.body.classList.add('ready');
});
