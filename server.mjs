// Dive inside — Cloud Run Node HTTP server.
//
// Serves the app shell, the isolated card frame, and the vendored OpenClicky
// drawing stage with strict per-target Content-Security-Policy headers.
// Reads GEMINI_API_KEY from the environment and never exposes or logs it.

import http from 'node:http';
import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { WebSocketServer } from 'ws';
import { buildStepProgram, createGenAIClient, parseSteps } from './core/flash-builder.mjs';
import { matchBackupProgram } from './core/backups.mjs';
import { connectLiveTutor, createLiveGenAIClient } from './core/gemini-live.mjs';
import { clientIpFromRequest, createGuardrails } from './core/guardrails.mjs';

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
    return {
      status: 503,
      upstream: '429',
      canUseBackup: true,
      message: 'Gemini is busy right now. Please try again in a moment.',
    };
  }
  if (status === 503 || status === 500 || /503|unavailable|overloaded/i.test(message)) {
    return {
      status: 503,
      upstream: status === 500 ? '500' : '503',
      canUseBackup: true,
      message: 'Gemini is temporarily unavailable. Please try again.',
    };
  }
  if (status === 401 || status === 403 || /api key|permission|unauthenticated/i.test(message)) {
    return {
      status: 503,
      upstream: String(status || 403),
      canUseBackup: false,
      message: 'Server Gemini API credentials were rejected.',
    };
  }
  return {
    status: 502,
    upstream: String(status || 'unknown'),
    canUseBackup: false,
    message: 'Could not generate a 3D model right now. Please try again.',
  };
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

function isSameOriginUpgrade(req) {
  const origin = req.headers.origin;
  if (!origin) return true;
  const host = req.headers.host;
  if (!host) return false;
  try {
    const parsed = new URL(origin);
    return parsed.host === host;
  } catch {
    return false;
  }
}

export function createServer({
  log = line => console.log(line),
  buildProgram = null,
  connectLive = null,
  guardrails = createGuardrails(),
  enableBackups = !buildProgram,
} = {}) {
  let cachedClient = null;
  let cachedKey = null;
  let cachedLiveClient = null;
  let cachedLiveKey = null;

  const getAiClient = () => {
    const key = getGeminiApiKey();
    if (!key) return null;
    if (!cachedClient || cachedKey !== key) {
      cachedClient = createGenAIClient(key);
      cachedKey = key;
    }
    return cachedClient;
  };

  const getLiveClient = () => {
    const key = getGeminiApiKey();
    if (!key) return null;
    if (!cachedLiveClient || cachedLiveKey !== key) {
      cachedLiveClient = createLiveGenAIClient(key);
      cachedLiveKey = key;
    }
    return cachedLiveClient;
  };

  const server = http.createServer(async (req, res) => {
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

      const ip = clientIpFromRequest(req);
      const allowed = guardrails.checkBuild(ip);
      if (!allowed.ok) {
        return finishJson(allowed.status, { error: allowed.message }, 'api/build');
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
        if (usageInfo) guardrails.recordFlashUsage(usageInfo);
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
        if (!headersSent && enableBackups && mapped.canUseBackup) {
          const backup = matchBackupProgram(topic, context);
          if (backup) {
            res.writeHead(200, {
              ...BASE_HEADERS,
              'Content-Type': 'text/plain; charset=utf-8',
              'Content-Security-Policy': PAGE_CSP,
              'Permissions-Policy': ISOLATED_PERMISSIONS,
              'X-Accel-Buffering': 'no',
            });
            res.end(backup.code);
            log(`POST api/build 200-backup key=${backup.key} upstream=${mapped.upstream} total=${totalMs}ms`);
            return;
          }
        }
        log(`POST api/build ${mapped.status} upstream=${mapped.upstream} total=${totalMs}ms`);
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

  // WebSocket relay for Gemini Live (/api/live)
  const wss = new WebSocketServer({ noServer: true, maxPayload: 512 * 1024 });

  server.on('upgrade', (req, socket, head) => {
    const pathname = (req.url || '/').split('?')[0];
    if (pathname !== '/api/live') {
      socket.write('HTTP/1.1 404 Not Found\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }
    if (!isSameOriginUpgrade(req)) {
      socket.write('HTTP/1.1 403 Forbidden\r\nConnection: close\r\n\r\n');
      socket.destroy();
      return;
    }

    const ip = clientIpFromRequest(req);
    const lease = guardrails.acquireLive(ip, req);
    if (!lease.ok) {
      const statusText = lease.status === 429 ? 'Too Many Requests' : 'Service Unavailable';
      socket.write(`HTTP/1.1 ${lease.status} ${statusText}\r\nConnection: close\r\n\r\n`);
      socket.destroy();
      log(`WS api/live rejected ${lease.status}`);
      return;
    }

    if (!connectLive && !getLiveClient()) {
      lease.release();
      socket.write('HTTP/1.1 503 Service Unavailable\r\nConnection: close\r\n\r\n');
      socket.destroy();
      log('WS api/live rejected 503 no-key');
      return;
    }

    // A rejected handshake never reaches the callback. Hand ownership to
    // the WebSocket only after the upgrade succeeds.
    socket.once('close', lease.release);
    wss.handleUpgrade(req, socket, head, ws => {
      socket.off('close', lease.release);
      handleLiveSocket(ws, req, ip, lease);
    });
  });

  async function handleLiveSocket(ws, _req, ip, lease) {
    const started = performance.now();
    let liveSession = null;
    let buildSeq = 0;
    const activeBuilds = new Map(); // callId -> AbortController
    let closed = false;
    let allowBuildModel = true;
    let blockReason = '';

    const sendWs = payload => {
      if (ws.readyState === 1) {
        ws.send(JSON.stringify(payload));
      }
    };

    const cleanup = () => {
      if (closed) return;
      closed = true;
      for (const controller of activeBuilds.values()) controller.abort();
      activeBuilds.clear();
      if (liveSession) {
        liveSession.close();
        liveSession = null;
      }
      lease.release();
      const totalMs = Math.round(performance.now() - started);
      log(`WS api/live closed total=${totalMs}ms`);
    };

    ws.on('close', cleanup);
    ws.on('error', cleanup);

    async function runToolBuild(callId, args) {
      if (!allowBuildModel) {
        log(`WS build_model blocked (${blockReason || 'not-allowed'})`);
        liveSession?.sendToolResult(
          callId,
          'build_model',
          {
            ok: false,
            blocked: true,
            doNotRetry: true,
            error:
              blockReason === 'click'
                ? 'Do not call build_model on a plain part click. Only explain the clicked part or answer the checkpoint in 1 to 2 sentences unless the learner clicks "What\'s inside?" or explicitly asks to zoom in.'
                : 'Do not call build_model while narrating steps. Explain the current step in 1 to 2 sentences.',
          },
          { scheduling: 'WHEN_IDLE' },
        );
        return;
      }

      const topic = typeof args?.topic === 'string' ? args.topic.trim().slice(0, MAX_FIELD_CHARS) : '';
      const context = typeof args?.context === 'string' ? args.context.trim().slice(0, MAX_FIELD_CHARS) : '';
      if (!topic) {
        liveSession?.sendToolResult(callId, 'build_model', { ok: false, doNotRetry: true, error: 'Missing topic.' });
        return;
      }

      const check = guardrails.checkBuild(ip);
      if (!check.ok) {
        sendWs({ type: 'buildError', message: check.message });
        liveSession?.sendToolResult(callId, 'build_model', { ok: false, doNotRetry: true, error: check.message });
        return;
      }

      const flashAi = buildProgram ? null : getAiClient();
      if (!buildProgram && !flashAi) {
        const message = 'GEMINI_API_KEY is not configured on the server.';
        sendWs({ type: 'buildError', message });
        liveSession?.sendToolResult(callId, 'build_model', { ok: false, doNotRetry: true, error: message });
        return;
      }

      // Cancel any earlier in-flight build so only the latest requested model streams.
      for (const prev of activeBuilds.values()) prev.abort();
      activeBuilds.clear();

      const controller = new AbortController();
      activeBuilds.set(callId, controller);
      const buildId = ++buildSeq;
      sendWs({ type: 'buildStart', buildId, topic, context });

      let fullCode = '';
      let usageInfo = null;
      let chunks = 0;

      const finishWithCode = (code, sourceLabel) => {
        const steps = parseSteps(code);
        const summaries = steps.map(s => ({ number: s.number, title: s.title, say: s.say }));
        sendWs({ type: 'buildDone', buildId, steps: summaries });
        log(sourceLabel);
        liveSession?.sendToolResult(
          callId,
          'build_model',
          {
            ok: true,
            stepCount: summaries.length,
            steps: summaries.map(s => ({ step: s.number, title: s.title, line: s.say })),
            instruction:
              'The page will now guide each step one at a time. Wait for each step turn, explain everything in plain everyday language without unexplained jargon, and do not call build_model while narrating.',
          },
          { scheduling: 'WHEN_IDLE' },
        );
      };

      try {
        const generator = buildProgram
          ? buildProgram({ topic, context, signal: controller.signal })
          : buildStepProgram({ ai: flashAi, topic, context, signal: controller.signal });

        for await (const event of generator) {
          if (controller.signal.aborted || closed) return;
          if (event.type === 'text' && event.text) {
            fullCode += event.text;
            chunks++;
            sendWs({ type: 'buildChunk', buildId, text: event.text });
          } else if (event.type === 'usage') {
            usageInfo = event;
          }
        }

        if (controller.signal.aborted || closed) return;

        if (usageInfo) guardrails.recordFlashUsage(usageInfo);
        finishWithCode(
          fullCode,
          `WS build_model 200 first=${usageInfo?.firstChunkMs ?? '-'}ms total=${usageInfo?.totalMs ?? '-'}ms chunks=${chunks} in=${usageInfo?.input ?? '-'} out=${usageInfo?.output ?? '-'}`,
        );
      } catch (err) {
        if (controller.signal.aborted || closed) return;
        const mapped = classifyGeminiError(err);
        if (!fullCode && enableBackups && mapped.canUseBackup) {
          const backup = matchBackupProgram(topic, context);
          if (backup) {
            sendWs({ type: 'buildChunk', buildId, text: backup.code });
            finishWithCode(
              backup.code,
              `WS build_model 200-backup key=${backup.key} upstream=${mapped.upstream}`,
            );
            return;
          }
        }
        log(`WS build_model ${mapped.status} upstream=${mapped.upstream}`);
        sendWs({ type: 'buildError', buildId, message: mapped.message });
        liveSession?.sendToolResult(
          callId,
          'build_model',
          {
            ok: false,
            doNotRetry: true,
            error: `${mapped.message} Do not automatically retry build_model; let the learner ask again.`,
          },
          { scheduling: 'WHEN_IDLE' },
        );
      } finally {
        if (activeBuilds.get(callId) === controller) activeBuilds.delete(callId);
      }
    }

    const onEvent = event => {
      if (closed) return;
      switch (event.type) {
        case 'ready':
          sendWs({ type: 'ready', maxSessionMs: lease.maxSessionMs });
          log(`WS api/live ready ${Math.round(performance.now() - started)}ms`);
          break;
        case 'audio':
          sendWs({ type: 'audio', data: event.data, sampleRate: event.sampleRate });
          break;
        case 'transcript':
          sendWs({ type: 'transcript', text: event.text });
          break;
        case 'interrupted':
          sendWs({ type: 'interrupted' });
          break;
        case 'turnComplete':
          sendWs({
            type: 'turnComplete',
            interactionStatus: event.interactionStatus,
            isIdle: event.isIdle,
          });
          break;
        case 'goAway':
          sendWs({ type: 'goAway', timeLeft: event.timeLeft });
          break;
        case 'usage': {
          const delta = guardrails.recordLiveUsage(event.usage);
          const snap = guardrails.snapshot();
          log(`WS api/live usage delta=$${delta.toFixed(4)} daily=$${snap.spentUsd.toFixed(4)}`);
          if (snap.spentUsd >= snap.dailyUsdCap) {
            sendWs({ type: 'error', code: 'budget_cap', message: 'Daily usage cap reached for this demo instance.' });
            ws.close(1000, 'budget cap');
          }
          break;
        }
        case 'toolCancel':
          for (const id of event.ids || []) {
            const ctrl = activeBuilds.get(id);
            if (ctrl) {
              ctrl.abort();
              activeBuilds.delete(id);
            }
          }
          break;
        case 'toolCall':
          if (event.name === 'build_model') {
            runToolBuild(event.id, event.args);
          } else {
            liveSession?.sendToolResult(event.id, event.name, {
              ok: false,
              error: 'Unknown tool.',
            });
          }
          break;
        case 'error':
          sendWs({ type: 'error', code: event.code || 'live_error', message: event.message });
          if (event.code === 'session_limit') {
            ws.close(1000, 'session limit');
          }
          break;
        case 'close':
          if (ws.readyState === 1) ws.close(1000, event.reason || 'live closed');
          break;
      }
    };

    try {
      const openFn = connectLive || (opts => connectLiveTutor({ ai: getLiveClient(), ...opts }));
      liveSession = await openFn({
        maxSessionMs: lease.maxSessionMs,
        onEvent,
      });
      if (closed) {
        liveSession.close();
        return;
      }
    } catch (err) {
      const mapped = classifyGeminiError(err);
      log(`WS api/live connect-error ${mapped.status}`);
      sendWs({ type: 'error', code: 'connect_failed', message: mapped.message });
      ws.close(1011, 'connect failed');
      cleanup();
      return;
    }

    ws.on('message', raw => {
      if (closed || !liveSession) return;
      let msg;
      try {
        msg = JSON.parse(String(raw));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;
      switch (msg.type) {
        case 'activityStart':
          allowBuildModel = true;
          blockReason = '';
          liveSession.startActivity();
          break;
        case 'audio':
          if (typeof msg.data === 'string' && msg.data.length > 0 && msg.data.length < 300_000) {
            liveSession.sendAudio(msg.data);
          }
          break;
        case 'activityEnd':
          allowBuildModel = true;
          blockReason = '';
          liveSession.endActivity();
          break;
        case 'sceneContext':
          if (typeof msg.text === 'string' && msg.text.trim() && liveSession.sendSilentContext) {
            liveSession.sendSilentContext(msg.text.trim().slice(0, 600));
          }
          break;
        case 'partClick': {
          const part = typeof msg.part === 'string' ? msg.part.trim().slice(0, 120) : '';
          if (!part) break;
          allowBuildModel = false;
          blockReason = 'click';
          const modelNote = typeof msg.currentTopic === 'string' && msg.currentTopic.trim()
            ? ` on the current model (${msg.currentTopic.trim().slice(0, 100)})`
            : '';
          liveSession.sendTextTurn(
            `learner clicked: ${part}${modelNote}. Explain what it is and what it does in 1 to 2 plain everyday sentences (or confirm/nudge if this answers your checkpoint). Do NOT call build_model.`,
          );
          break;
        }
        case 'stepTurn':
          if (typeof msg.text === 'string' && msg.text.trim()) {
            allowBuildModel = false;
            blockReason = 'narration';
            liveSession.sendTextTurn(msg.text.trim().slice(0, 1200));
          }
          break;
        case 'dive': {
          const topic = typeof msg.topic === 'string' ? msg.topic.trim().slice(0, MAX_FIELD_CHARS) : '';
          const context = typeof msg.context === 'string' ? msg.context.trim().slice(0, MAX_FIELD_CHARS) : '';
          if (!topic) break;
          allowBuildModel = true;
          blockReason = '';
          const prompt = context
            ? `The learner explicitly clicked "What's inside?" to dive deeper: ${topic} (${context}). Call build_model now.`
            : `The learner explicitly clicked "What's inside?" to dive deeper: ${topic}. Call build_model now.`;
          liveSession.sendTextTurn(prompt);
          break;
        }
        case 'text':
          if (typeof msg.text === 'string' && msg.text.trim()) {
            const clean = msg.text.trim().slice(0, 1200);
            if (/^learner clicked:/i.test(clean)) {
              allowBuildModel = false;
              blockReason = 'click';
            } else if (/^Step \d+/i.test(clean)) {
              allowBuildModel = false;
              blockReason = 'narration';
            } else {
              allowBuildModel = true;
              blockReason = '';
            }
            liveSession.sendTextTurn(clean);
          }
          break;
      }
    });
  }

  return server;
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
