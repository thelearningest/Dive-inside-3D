// Dive inside — Cloud Run Node HTTP server.
//
// Serves the app shell, the isolated card frame, and the vendored OpenClicky
// drawing stage with strict per-target Content-Security-Policy headers.
// Reads GEMINI_API_KEY from the environment and never exposes or logs it.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildStepProgram, createGenAIClient } from './core/flash-builder.mjs';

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
const MAX_JSON_BODY_BYTES = 8 * 1024;
const MAX_FIELD_CHARS = 400;

export function getGeminiApiKey() {
  const key = process.env.GEMINI_API_KEY;
  return typeof key === 'string' && key.trim() ? key.trim() : null;
}

async function readJsonBody(req, maxBytes = MAX_JSON_BODY_BYTES) {
  const chunks = [];
  let total = 0;
  for await (const chunk of req) {
    total += chunk.length;
    if (total > maxBytes) {
      const err = new Error('Request body too large.');
      err.statusCode = 413;
      throw err;
    }
    chunks.push(chunk);
  }
  const raw = Buffer.concat(chunks).toString('utf8').trim();
  if (!raw) return {};
  try {
    return JSON.parse(raw);
  } catch {
    const err = new Error('Invalid JSON body.');
    err.statusCode = 400;
    throw err;
  }
}

function classifyGeminiError(err) {
  const status = Number(err?.status || err?.statusCode || 0);
  const message = String(err?.message || '');
  if (status === 429 || /429|resource_exhausted|quota/i.test(message)) {
    return { status: 503, message: 'Gemini is busy right now. Please try again in a moment.' };
  }
  if (status === 503 || status === 500 || /503|unavailable|overloaded/i.test(message)) {
    return { status: 503, message: 'Gemini is temporarily unavailable. Please try again.' };
  }
  if (status === 401 || status === 403 || /api key|permission|unauthenticated/i.test(message)) {
    return { status: 503, message: 'Server Gemini API credentials were rejected.' };
  }
  return { status: 502, message: 'Could not generate a 3D model right now. Please try again.' };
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

export function createServer({ log = line => console.log(line), buildProgram = null } = {}) {
  let cachedClient = null;
  let cachedKey = null;

  const getAiClient = () => {
    const key = getGeminiApiKey();
    if (!key) return null;
    if (!cachedClient || cachedKey !== key) {
      cachedClient = createGenAIClient(key);
      cachedKey = key;
    }
    return cachedClient;
  };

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

    const finishJson = (status, obj, label) =>
      finish(
        status,
        JSON.stringify(obj),
        {
          'Content-Type': 'application/json; charset=utf-8',
          'Content-Security-Policy': PAGE_CSP,
          'Permissions-Policy': ISOLATED_PERMISSIONS,
        },
        label,
      );

    if (pathname === '/healthz') {
      if (method !== 'GET' && method !== 'HEAD') {
        return finish(405, 'Method not allowed.', { Allow: 'GET, HEAD' }, 'healthz');
      }
      return finishJson(
        200,
        {
          ok: true,
          geminiConfigured: Boolean(getGeminiApiKey()),
        },
        'healthz',
      );
    }

    if (pathname === '/api/build') {
      if (method !== 'POST') {
        return finish(405, 'Method not allowed.', { Allow: 'POST' }, 'api/build');
      }

      let body;
      try {
        body = await readJsonBody(req);
      } catch (err) {
        return finishJson(err.statusCode || 400, { error: err.message }, 'api/build');
      }

      const topic = typeof body?.topic === 'string' ? body.topic.trim() : '';
      const context = typeof body?.context === 'string' ? body.context.trim() : '';
      if (!topic) {
        return finishJson(400, { error: 'Please ask a question or name a topic.' }, 'api/build');
      }
      if (topic.length > MAX_FIELD_CHARS || context.length > MAX_FIELD_CHARS) {
        return finishJson(400, { error: 'Question is too long. Please keep it concise.' }, 'api/build');
      }

      let ai = null;
      if (!buildProgram) {
        ai = getAiClient();
        if (!ai) {
          return finishJson(
            503,
            { error: 'GEMINI_API_KEY is not configured on the server.' },
            'api/build',
          );
        }
      }

      const abortController = new AbortController();
      const onClose = () => {
        if (!res.writableEnded) abortController.abort();
      };
      req.on('close', onClose);
      res.on('close', onClose);

      let headersSent = false;
      let usageInfo = null;
      let chunkCount = 0;

      try {
        const generator = buildProgram
          ? buildProgram({ topic, context, signal: abortController.signal })
          : buildStepProgram({ ai, topic, context, signal: abortController.signal });

        for await (const event of generator) {
          if (abortController.signal.aborted) break;
          if (event.type === 'text' && event.text) {
            if (!headersSent) {
              headersSent = true;
              res.writeHead(200, {
                ...BASE_HEADERS,
                'Content-Type': 'text/plain; charset=utf-8',
                'Content-Security-Policy': PAGE_CSP,
                'Permissions-Policy': ISOLATED_PERMISSIONS,
                'X-Accel-Buffering': 'no',
              });
              if (typeof res.flushHeaders === 'function') res.flushHeaders();
            }
            res.write(event.text);
            chunkCount++;
          } else if (event.type === 'usage') {
            usageInfo = event;
          }
        }

        if (!headersSent) {
          return finishJson(502, { error: 'Model returned an empty program. Please try again.' }, 'api/build');
        }

        res.end();
        const totalMs = Math.round(performance.now() - started);
        const firstMs = usageInfo?.firstChunkMs ?? '-';
        const inTok = usageInfo?.input ?? '-';
        const outTok = usageInfo?.output ?? '-';
        log(`POST api/build 200 first=${firstMs}ms total=${totalMs}ms chunks=${chunkCount} in=${inTok} out=${outTok}`);
        return;
      } catch (err) {
        if (abortController.signal.aborted) {
          const totalMs = Math.round(performance.now() - started);
          log(`POST api/build aborted total=${totalMs}ms`);
          if (!res.writableEnded) res.end();
          return;
        }
        const mapped = classifyGeminiError(err);
        const totalMs = Math.round(performance.now() - started);
        log(`POST api/build ${mapped.status} total=${totalMs}ms`);
        if (!headersSent) {
          return finishJson(mapped.status, { error: mapped.message }, 'api/build');
        }
        if (!res.writableEnded) res.end();
        return;
      } finally {
        req.off('close', onClose);
        res.off('close', onClose);
      }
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
