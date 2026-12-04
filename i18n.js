// Minimal i18n: JSON dictionaries in locales/, hot language switching, English fallback.
export const SUPPORTED = ['de', 'en', 'fr'];
export const DEFAULT_LANG = 'en';
const STORAGE_KEY = 'pdf-editor.lang';

const dictionaries = new Map();
let current = DEFAULT_LANG;

function storageGet() {
  try { return localStorage.getItem(STORAGE_KEY); } catch { return null; }
}
function storageSet(value) {
  try { localStorage.setItem(STORAGE_KEY, value); } catch { /* private mode: ignore */ }
}

/** Language stored on the device, else the first match in navigator.languages, else English. */
export function detectLanguage(languages = navigator.languages || [navigator.language]) {
  const stored = storageGet();
  if (SUPPORTED.includes(stored)) return stored;
  for (const tag of languages || []) {
    const base = String(tag).toLowerCase().split(/[-_]/)[0];
    if (SUPPORTED.includes(base)) return base;
  }
  return DEFAULT_LANG;
}

async function load(lang) {
  if (dictionaries.has(lang)) return dictionaries.get(lang);
  const res = await fetch(`locales/${lang}.json`);
  if (!res.ok) throw new Error(`locale ${lang}: HTTP ${res.status}`);
  const dict = await res.json();
  dictionaries.set(lang, dict);
  return dict;
}

export function getLanguage() {
  return current;
}

/** Translate `key`, replacing {name} placeholders. Falls back to English, then to the key. */
export function t(key, vars) {
  const dict = dictionaries.get(current) || {};
  const fallback = dictionaries.get(DEFAULT_LANG) || {};
  let str = dict[key] ?? fallback[key];
  if (str === undefined) {
    console.warn(`[i18n] missing key: ${key}`);
    str = key;
  }
  if (vars) str = str.replace(/\{(\w+)\}/g, (m, name) => (name in vars ? String(vars[name]) : m));
  return str;
}

/** Apply translations to every element carrying data-i18n* attributes under root. */
export function applyTranslations(root = document) {
  for (const el of root.querySelectorAll('[data-i18n]')) el.textContent = t(el.dataset.i18n);
  const attrs = [
    ['i18nAria', 'aria-label'],
    ['i18nTitle', 'title'],
    ['i18nPlaceholder', 'placeholder'],
    ['i18nAlt', 'alt'],
    ['i18nContent', 'content'],
  ];
  for (const [ds, attr] of attrs) {
    const sel = `[data-${ds.replace(/[A-Z]/g, (c) => '-' + c.toLowerCase())}]`;
    for (const el of root.querySelectorAll(sel)) el.setAttribute(attr, t(el.dataset[ds]));
  }
}

/** Format a date using the pattern from the active locale (e.g. DD/MM/YYYY, DD.MM.YYYY). */
export function formatDate(date = new Date()) {
  const pad = (n) => String(n).padStart(2, '0');
  return t('format.date')
    .replace('DD', pad(date.getDate()))
    .replace('MM', pad(date.getMonth() + 1))
    .replace('YYYY', String(date.getFullYear()));
}

/** Switch language without reloading: dictionaries, <html lang>, manifest, title, then notify. */
export async function setLanguage(lang, { persist = true } = {}) {
  if (!SUPPORTED.includes(lang)) lang = DEFAULT_LANG;
  await load(DEFAULT_LANG);
  try {
    await load(lang);
  } catch (err) {
    console.error(err);
    lang = DEFAULT_LANG;
  }
  current = lang;
  if (persist) storageSet(lang);
  const html = document.documentElement;
  html.lang = lang;
  const manifest = document.querySelector('link[rel="manifest"]');
  if (manifest) {
    // Replace the element (not only href) so browsers re-read the manifest.
    const next = manifest.cloneNode();
    next.href = `manifest.${lang}.webmanifest`;
    manifest.replaceWith(next);
  }
  document.title = t('app.name');
  applyTranslations();
  document.dispatchEvent(new CustomEvent('langchange', { detail: { lang } }));
  return lang;
}
