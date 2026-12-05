// Dive inside — Gemini Flash step-by-step 3D program builder.
//
// Streams a 3-to-5-step drawing program for OpenClicky's stage using
// gemini-3.8-flash with thinkingLevel LOW (the fastest allowed setting).
// Never logs learner prompts or topics — callers log timings and token counts only.

import fs from 'node:fs/promises';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { GoogleGenAI } from '@google/genai';

const __dirname = path.dirname(fileURLToPath(import.meta.url));
const PROMPT_PATH = path.resolve(__dirname, '..', 'prompts', 'builder.md');

export const BUILDER_MODEL = 'gemini-3.8-flash';
// LOW is the fastest level gemini-3.8-flash accepts. BUILDER_THINKING_LEVEL (LOW, MEDIUM or HIGH)
// overrides it for comparisons without a code change.
const THINKING_LEVELS = new Set(['LOW', 'MEDIUM', 'HIGH']);
const envThinkingLevel = String(process.env.BUILDER_THINKING_LEVEL || '').trim().toUpperCase();
export const DEFAULT_THINKING_LEVEL = THINKING_LEVELS.has(envThinkingLevel) ? envThinkingLevel : 'LOW';

let cachedPrompt = null;
let cachedMtimeMs = 0;

export async function loadBuilderPrompt() {
  const stat = await fs.stat(PROMPT_PATH);
  if (cachedPrompt && stat.mtimeMs === cachedMtimeMs) {
    return cachedPrompt;
  }
  const text = await fs.readFile(PROMPT_PATH, 'utf8');
  cachedPrompt = text.trim();
  cachedMtimeMs = stat.mtimeMs;
  return cachedPrompt;
}

export function createGenAIClient(apiKey) {
  return new GoogleGenAI({ apiKey });
}

// Strips accidental opening/closing markdown code fences while streaming,
// holding back only the tiny leading/trailing fence characters so Step 1
// starts streaming to the stage immediately.
export function createFenceCleaner() {
  let seenStart = false;
  let headBuffer = '';
  let tailBuffer = '';

  function push(chunk) {
    let text = String(chunk || '');
    if (!text) return '';

    if (!seenStart) {
      headBuffer += text;
      const trimmedLeft = headBuffer.replace(/^\s+/, '');
      if (!trimmedLeft) return '';

      // Could still be an opening fence like ```js\n
      if (trimmedLeft.startsWith('`')) {
        if (trimmedLeft.length < 3) return '';
        if (trimmedLeft.startsWith('```')) {
          const nl = trimmedLeft.indexOf('\n');
          if (nl === -1) return '';
          text = trimmedLeft.slice(nl + 1);
          headBuffer = '';
          seenStart = true;
        } else {
          text = headBuffer;
          headBuffer = '';
          seenStart = true;
        }
      } else {
        text = headBuffer;
        headBuffer = '';
        seenStart = true;
      }
    }

    // Hold back a few trailing chars in case a closing ``` fence splits across chunks.
    const combined = tailBuffer + text;
    const hold = 12;
    if (combined.length <= hold) {
      tailBuffer = combined;
      return '';
    }
    const emit = combined.slice(0, combined.length - hold);
    tailBuffer = combined.slice(combined.length - hold);
    return emit;
  }

  function flush() {
    let rest = (!seenStart ? headBuffer : '') + tailBuffer;
    headBuffer = '';
    tailBuffer = '';
    seenStart = true;
    rest = rest.replace(/^\s*```[a-zA-Z0-9_-]*\s*\n/, '');
    rest = rest.replace(/\n?\s*```\s*$/, '');
    return rest;
  }

  return { push, flush };
}

export function formatUserPrompt({ topic, context }) {
  const cleanTopic = String(topic || '').trim();
  const cleanContext = String(context || '').trim();
  if (cleanContext) {
    return `Topic: ${cleanTopic}\nContext: ${cleanContext}`;
  }
  return `Topic: ${cleanTopic}`;
}

function isTransientFlashError(err) {
  const status = Number(err?.status || err?.statusCode || 0);
  const message = String(err?.message || '');
  return (
    status === 503 ||
    status === 500 ||
    status === 429 ||
    /503|429|unavailable|overloaded|resource_exhausted|internal/i.test(message)
  );
}

function delayWithAbort(ms, signal) {
  return new Promise((resolve, reject) => {
    if (signal?.aborted) {
      reject(signal.reason || new DOMException('Aborted', 'AbortError'));
      return;
    }
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    const onAbort = () => {
      clearTimeout(timer);
      reject(signal.reason || new DOMException('Aborted', 'AbortError'));
    };
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

// Streams { type: 'text', text } chunks, ending with a single { type: 'usage', ... } record.
// Automatically retries once on transient 503/500/429 before the first chunk is emitted.
export async function* buildStepProgram({
  ai,
  topic,
  context = '',
  signal,
  model = BUILDER_MODEL,
  thinkingLevel = DEFAULT_THINKING_LEVEL,
  instructions,
  maxRetries = 1,
}) {
  const systemInstruction = instructions || (await loadBuilderPrompt());
  const started = performance.now();
  let firstChunkMs = null;
  let usage = null;
  let yieldedAny = false;

  for (let attempt = 0; attempt <= maxRetries; attempt++) {
    try {
      const stream = await ai.models.generateContentStream({
        model,
        contents: [{ role: 'user', parts: [{ text: formatUserPrompt({ topic, context }) }] }],
        config: {
          systemInstruction,
          thinkingConfig: { thinkingLevel },
          abortSignal: signal,
        },
      });

      const cleaner = createFenceCleaner();

      for await (const chunk of stream) {
        if (chunk.usageMetadata) usage = chunk.usageMetadata;
        const raw = chunk.text;
        if (!raw) continue;
        const cleaned = cleaner.push(raw);
        if (cleaned) {
          if (firstChunkMs === null) firstChunkMs = Math.round(performance.now() - started);
          yieldedAny = true;
          yield { type: 'text', text: cleaned };
        }
      }

      const tail = cleaner.flush();
      if (tail) {
        if (firstChunkMs === null) firstChunkMs = Math.round(performance.now() - started);
        yieldedAny = true;
        yield { type: 'text', text: tail };
      }

      break;
    } catch (err) {
      if (signal?.aborted || yieldedAny || attempt >= maxRetries || !isTransientFlashError(err)) {
        throw err;
      }
      await delayWithAbort(400, signal);
    }
  }

  const totalMs = Math.round(performance.now() - started);
  const input =
    usage && Number.isFinite(usage.promptTokenCount) ? usage.promptTokenCount : null;
  const candidates =
    usage && Number.isFinite(usage.candidatesTokenCount) ? usage.candidatesTokenCount : null;
  const thoughts =
    usage && Number.isFinite(usage.thoughtsTokenCount) ? usage.thoughtsTokenCount : 0;
  const output = candidates !== null ? candidates + thoughts : null;

  yield {
    type: 'usage',
    input,
    output,
    thoughts: candidates !== null ? thoughts : null,
    firstChunkMs,
    totalMs,
  };
}

// Parses a step-based drawing program into structured steps for timelines and Phase 3 Live sync.
export function parseSteps(program) {
  const lines = String(program || '').split(/\r?\n/);
  const stepHeader = /^\s*step\(\s*(\d+)\s*\)\s*;?\s*(?:\/\/\s*(.*))?$/;
  const sayPattern = /^\s*say\(\s*(['"])((?:\\.|(?!\1).)*)\1\s*\)\s*;?\s*$/;
  const steps = [];
  let preamble = [];
  let current = null;

  const unescapeString = str =>
    str
      .replace(/\\'/g, "'")
      .replace(/\\"/g, '"')
      .replace(/\\n/g, ' ')
      .replace(/\\\\/g, '\\');

  for (const line of lines) {
    const match = stepHeader.exec(line);
    if (match) {
      if (current) steps.push(current);
      const number = Number(match[1]);
      const title = (match[2] || `Step ${number}`).trim();
      current = {
        number,
        title,
        say: '',
        lines: [...preamble, line],
      };
      preamble = [];
      continue;
    }

    if (!current) {
      if (line.trim()) preamble.push(line);
      continue;
    }

    current.lines.push(line);
    if (!current.say) {
      const sayMatch = sayPattern.exec(line);
      if (sayMatch) current.say = unescapeString(sayMatch[2]).trim();
    }
  }

  if (current) steps.push(current);

  return steps.map(step => ({
    number: step.number,
    title: step.title,
    say: step.say,
    code: step.lines.join('\n'),
  }));
}
