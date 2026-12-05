// Dive inside — Cloud Run Node HTTP server.
//
// Serves the app shell, the isolated card frame, and the vendored OpenClicky
// drawing stage with strict per-target Content-Security-Policy headers.
// Reads GEMINI_API_KEY from the environment and never exposes or logs it.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PUBLIC_DIR = path.join(__dirname, 'public');
const CARD_FILE = path.join(PUBLIC_DIR, 'card.html');
const WORKER_FILE = path.join(PUBLIC_DIR, 'draw-stage', 'stage-worker.js');

export const DEFAULT_PORT = 8080;

const MIME_TYPES = {
  '.html': 'text/html; charset=utf-8',
  '.js': 'text/javascript; charset=utf-8',
  '.mjs': 'text/javascript; charset=utf-8',
  '.css': 'text/css; charset=utf-8',
  '.json': 'application/json; charset=utf-8',
  '.svg': 'image/svg+xml',
  '.png': 'image/png',
  '.txt': 'text/plain; charset=utf-8',
  '.md': 'text/plain; charset=utf-8',
};

// Host page: self-hosted assets, same-origin API/WebSocket, card iframe.
export const PAGE_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data: blob:",
  "font-src 'self'",
  "connect-src 'self'",
  "frame-src 'self'",
  "worker-src 'self'",
  "base-uri 'none'",
  "form-action 'none'",
  "frame-ancestors 'none'",
].join('; ');

// Isolated card frame hosting OpenClicky's stage: no network, self base-uri for /draw-stage/.
export const CARD_CSP = [
  "default-src 'none'",
  "script-src 'self'",
  "style-src 'self'",
  "img-src 'self' data:",
  "font-src 'self'",
  "connect-src 'none'",
  "worker-src 'self'",
  "base-uri 'self'",
  "form-action 'none'",
  "frame-ancestors 'self'",
].join('; ');

// Stage worker: runs generated drawing statements via new Function with zero network or nested workers.
export const WORKER_CSP = [
  "default-src 'none'",
  "script-src 'unsafe-eval'",
  "connect-src 'none'",
  "worker-src 'none'",
].join('; ');

const BASE_HEADERS = {
  'X-Content-Type-Options': 'nosniff',
  'Referrer-Policy': 'no-referrer',
  'Cross-Origin-Opener-Policy': 'same-origin',
  'Cross-Origin-Resource-Policy': 'same-origin',
  'Cache-Control': 'no-store',
};

const PAGE_PERMISSIONS = 'camera=(), microphone=(self), geolocation=()';
const ISOLATED_PERMISSIONS = 'camera=(), microphone=(), geolocation=()';

export function getGeminiApiKey() {
  const key = process.env.GEMINI_API_KEY;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

export function resolvePublicFile(rawPathname) {
  let decoded;
  try {
    decoded = decodeURIComponent(rawPathname);
  } catch {
    return null;
  }
  if (decoded.includes('\0')) return null;
  const normalized = decoded === '/' ? '/index.html' : decoded;
  const segments = normalized.split('/').filter(Boolean);
  if (segments.length === 0) return null;
  if (segments.some(seg => seg === '.' || seg === '..' || seg.startsWith('.'))) {
    return null;
  }
  const fullPath = path.join(PUBLIC_DIR, ...segments);
  return fullPath.startsWith(PUBLIC_DIR + path.sep) ? fullPath : null;
}

function securityHeadersFor(filePath) {
  if (filePath === WORKER_FILE) {
    return {
      'Content-Security-Policy': WORKER_CSP,
      'Permissions-Policy': ISOLATED_PERMISSIONS,
    };
  }
  if (filePath === CARD_FILE) {
    return {
      'Content-Security-Policy': CARD_CSP,
      'Permissions-Policy': ISOLATED_PERMISSIONS,
    };
  }
  return {
    'Content-Security-Policy': PAGE_CSP,
    'Permissions-Policy': PAGE_PERMISSIONS,
  };
}

export function createServer({ log = line => console.log(line) } = {}) {
  return http.createServer(async (req, res) => {
    const started = performance.now();
    const method = req.method || 'GET';
    const pathname = (req.url || '/').split('?')[0];

    const finish = (status, body, extraHeaders, label) => {
      const headers = {
        ...BASE_HEADERS,
        'Content-Type': 'text/plain; charset=utf-8',
        ...extraHeaders,
      };
      res.writeHead(status, headers);
      res.end(method === 'HEAD' ? undefined : body);
      const ms = (performance.now() - started).toFixed(1);
      log(`${method} ${label} ${status} ${ms}ms`);
    };

    if (pathname === '/healthz') {
      if (method !== 'GET' && method !== 'HEAD') {
        return finish(405, 'Method not allowed.', { Allow: 'GET, HEAD' }, 'healthz');
      }
      const payload = JSON.stringify({
        ok: true,
        geminiConfigured: Boolean(getGeminiApiKey()),
      });
      return finish(
        200,
        payload,
        {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Security-Policy': PAGE_CSP,
          'Permissions-Policy': ISOLATED_PERMISSIONS,
        },
        'healthz',
      );
    }

    if (method !== 'GET' && method !== 'HEAD') {
      return finish(405, 'Method not allowed.', { Allow: 'GET, HEAD' }, 'static');
    }

    const filePath = resolvePublicFile(pathname);
    if (!filePath) {
      return finish(404, 'Not found.', { 'Content-Security-Policy': PAGE_CSP }, 'not-found');
    }

    let data;
    try {
      const stat = await fs.stat(filePath);
      if (!stat.isFile()) {
        return finish(404, 'Not found.', { 'Content-Security-Policy': PAGE_CSP }, 'not-found');
      }
      data = await fs.readFile(filePath);
    } catch {
      return finish(404, 'Not found.', { 'Content-Security-Policy': PAGE_CSP }, 'not-found');
    }

    const ext = path.extname(filePath).toLowerCase();
    const contentType = MIME_TYPES[ext] || 'application/octet-stream';
    return finish(
      200,
      data,
      {
        'Content-Type': contentType,
        ...securityHeadersFor(filePath),
      },
      path.relative(PUBLIC_DIR, filePath),
    );
  });
}

const isEntrypoint =
  process.argv[1] && path.resolve(process.argv[1]) === fileURLToPath(import.meta.url);

if (isEntrypoint) {
  const port = Number(process.env.PORT) || DEFAULT_PORT;
  const host = process.env.HOST || '0.0.0.0';
  const server = createServer();
  server.listen(port, host, () => {
    const addr = server.address();
    const shownHost = host === '0.0.0.0' ? '127.0.0.1' : host;
    console.log(
      `Dive inside server listening on http://${shownHost}:${addr.port} (GEMINI_API_KEY: ${getGeminiApiKey() ? 'set' : 'not set'})`,
    );
  });
}
