// Minimal static server mimicking GitHub Pages: serves the repo under /pdf-editor/.
// Usage: node scripts/serve.mjs [port]   ->  http://localhost:8080/pdf-editor/
import { createServer } from 'node:http';
import { readFile, stat } from 'node:fs/promises';
import { join, extname, normalize, dirname } from 'node:path';
import { fileURLToPath } from 'node:url';

const root = join(dirname(fileURLToPath(import.meta.url)), '..');
export const BASE = '/pdf-editor/';
const TYPES = {
  '.html': 'text/html; charset=utf-8', '.js': 'text/javascript; charset=utf-8', '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8', '.json': 'application/json; charset=utf-8',
  '.webmanifest': 'application/manifest+json; charset=utf-8', '.png': 'image/png', '.svg': 'image/svg+xml',
  '.wasm': 'application/wasm', '.bcmap': 'application/octet-stream', '.pfb': 'application/octet-stream',
  '.ttf': 'font/ttf', '.icc': 'application/vnd.iccprofile', '.pdf': 'application/pdf',
};
const ALLOWED = /^(index\.html|app\.js|i18n\.js|geometry\.js|content-scan\.js|styles\.css|service-worker\.js|manifest\.(de|en|fr)\.webmanifest|(locales|icons|vendor)\/.+)$/;

export function startServer(port = 0) {
  const hits = [];
  const server = createServer(async (req, res) => {
    const url = new URL(req.url, 'http://x');
    hits.push(url.pathname);
    if (!url.pathname.startsWith(BASE)) {
      res.writeHead(url.pathname === '/pdf-editor' ? 301 : 404, { Location: BASE });
      return res.end();
    }
    let rel = decodeURIComponent(url.pathname.slice(BASE.length)) || 'index.html';
    rel = normalize(rel).replace(/^(\.\.(\/|\\|$))+/, '');
    if (!ALLOWED.test(rel)) { res.writeHead(404); return res.end('Not found'); }
    try {
      const file = join(root, rel);
      await stat(file);
      res.writeHead(200, { 'Content-Type': TYPES[extname(file)] || 'application/octet-stream', 'Cache-Control': 'no-cache' });
      res.end(await readFile(file));
    } catch {
      res.writeHead(404); res.end('Not found');
    }
  });
  return new Promise((resolve) => server.listen(port, '127.0.0.1', () => resolve({ server, hits, port: server.address().port })));
}

if (process.argv[1] === fileURLToPath(import.meta.url)) {
  const { port } = await startServer(Number(process.argv[2] || 8080));
  console.log(`http://localhost:${port}${BASE}`);
}
