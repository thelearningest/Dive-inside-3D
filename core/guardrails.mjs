// Dive inside — Server-side cost, concurrency, session-duration, and rate guardrails.
//
// Tracks approximate daily USD spend from Gemini usageMetadata, limits concurrent
// Live sessions, sets their duration cap, and rate-limits by IP.
// Never stores or logs learner words, prompts, or audio.

const PER_MILLION = 1_000_000;

// Paid-tier rates recorded in docs/PLAN.md (USD per 1M tokens).
const RATES = {
  flash: {
    input: 0.75,
    output: 3.75,
  },
  live: {
    inputText: 0.75,
    inputAudio: 3.0,
    inputImage: 1.0,
    outputText: 4.5,
    outputAudio: 12.0,
  },
};

export const DEFAULT_DAILY_USD_CAP = 15;
export const DEFAULT_LIVE_SESSION_MAX_MS = 600_000; // 10 minutes
const LOCAL_LIVE_SESSION_MAX_MS = 900_000; // 15 minutes
export const DEFAULT_MAX_CONCURRENT_LIVE = 6;
export const DEFAULT_RATE_WINDOW_MS = 10 * 60_000; // 10 minutes
export const DEFAULT_BUILD_LIMIT_PER_WINDOW = 40;
export const DEFAULT_LIVE_LIMIT_PER_WINDOW = 15;

function utcDayKey(nowMs = Date.now()) {
  return new Date(nowMs).toISOString().slice(0, 10);
}

function numEnv(name, fallback) {
  const raw = process.env[name];
  if (raw == null || raw === '') return fallback;
  const parsed = Number(raw);
  return Number.isFinite(parsed) && parsed > 0 ? parsed : fallback;
}

export function estimateFlashCostUsd({ input = 0, output = 0 } = {}) {
  const inTok = Number.isFinite(input) && input > 0 ? input : 0;
  const outTok = Number.isFinite(output) && output > 0 ? output : 0;
  return (inTok * RATES.flash.input + outTok * RATES.flash.output) / PER_MILLION;
}

export function estimateLiveUsageCostUsd(usage) {
  if (!usage || typeof usage !== 'object') return 0;

  let inputCost = 0;
  if (Array.isArray(usage.promptTokensDetails) && usage.promptTokensDetails.length > 0) {
    for (const detail of usage.promptTokensDetails) {
      const count = Number(detail?.tokenCount || 0);
      if (!(count > 0)) continue;
      const mod = String(detail?.modality || '').toUpperCase();
      if (mod.includes('AUDIO')) inputCost += (count * RATES.live.inputAudio) / PER_MILLION;
      else if (mod.includes('IMAGE')) inputCost += (count * RATES.live.inputImage) / PER_MILLION;
      else inputCost += (count * RATES.live.inputText) / PER_MILLION;
    }
  } else if (Number.isFinite(usage.promptTokenCount) && usage.promptTokenCount > 0) {
    // Conservative estimate when modality breakdown is absent.
    inputCost += (usage.promptTokenCount * RATES.live.inputAudio) / PER_MILLION;
  }

  let outputCost = 0;
  if (Array.isArray(usage.responseTokensDetails) && usage.responseTokensDetails.length > 0) {
    for (const detail of usage.responseTokensDetails) {
      const count = Number(detail?.tokenCount || 0);
      if (!(count > 0)) continue;
      const mod = String(detail?.modality || '').toUpperCase();
      if (mod.includes('AUDIO')) outputCost += (count * RATES.live.outputAudio) / PER_MILLION;
      else outputCost += (count * RATES.live.outputText) / PER_MILLION;
    }
  } else if (Number.isFinite(usage.responseTokenCount) && usage.responseTokenCount > 0) {
    outputCost += (usage.responseTokenCount * RATES.live.outputAudio) / PER_MILLION;
  } else if (Number.isFinite(usage.candidatesTokenCount) && usage.candidatesTokenCount > 0) {
    outputCost += (usage.candidatesTokenCount * RATES.live.outputAudio) / PER_MILLION;
  }

  return inputCost + outputCost;
}

export function clientIpFromRequest(req) {
  const xff = req?.headers?.['x-forwarded-for'];
  if (typeof xff === 'string' && xff.trim()) {
    return xff.split(',')[0].trim();
  }
  return req?.socket?.remoteAddress || 'unknown';
}

export function createGuardrails({
  dailyUsdCap = numEnv('DAILY_USD_CAP', DEFAULT_DAILY_USD_CAP),
  liveSessionMaxMs = numEnv('LIVE_SESSION_MAX_MS', null),
  maxConcurrentLive = numEnv('MAX_CONCURRENT_LIVE', DEFAULT_MAX_CONCURRENT_LIVE),
  rateWindowMs = DEFAULT_RATE_WINDOW_MS,
  buildLimitPerWindow = DEFAULT_BUILD_LIMIT_PER_WINDOW,
  liveLimitPerWindow = DEFAULT_LIVE_LIMIT_PER_WINDOW,
  now = () => Date.now(),
} = {}) {
  let day = utcDayKey(now());
  let spentUsd = 0;
  let activeLive = 0;
  const buildHits = new Map(); // ip -> timestamps[]
  const liveHits = new Map();  // ip -> timestamps[]

  function rollDayIfNeeded() {
    const currentDay = utcDayKey(now());
    if (currentDay !== day) {
      day = currentDay;
      spentUsd = 0;
    }
  }

  function pruneAndCheck(map, ip, limit) {
    const t = now();
    const cutoff = t - rateWindowMs;
    const key = String(ip || 'unknown');
    const prev = map.get(key) || [];
    const recent = prev.filter(ts => ts > cutoff);
    if (recent.length >= limit) {
      map.set(key, recent);
      return false;
    }
    recent.push(t);
    map.set(key, recent);
    // Keep map bounded if many IPs connect over a long run.
    if (map.size > 2000) {
      for (const [k, list] of map) {
        if (!list.some(ts => ts > cutoff)) map.delete(k);
      }
    }
    return true;
  }

  function checkDailyBudget() {
    rollDayIfNeeded();
    if (spentUsd >= dailyUsdCap) {
      return {
        ok: false,
        status: 503,
        message: 'Daily usage cap reached for this demo instance.',
      };
    }
    return { ok: true };
  }

  function checkBuild(ip) {
    const budget = checkDailyBudget();
    if (!budget.ok) return budget;
    if (!pruneAndCheck(buildHits, ip, buildLimitPerWindow)) {
      return {
        ok: false,
        status: 429,
        message: 'Too many requests from this address. Please wait a minute and try again.',
      };
    }
    return { ok: true };
  }

  function acquireLive(ip, req) {
    const budget = checkDailyBudget();
    if (!budget.ok) return budget;
    if (activeLive >= maxConcurrentLive) {
      return {
        ok: false,
        status: 503,
        message: 'All voice tutor sessions are currently busy. Try typing a question or retry shortly.',
      };
    }
    if (!pruneAndCheck(liveHits, ip, liveLimitPerWindow)) {
      return {
        ok: false,
        status: 429,
        message: 'Too many voice sessions started recently. Please wait a minute.',
      };
    }
    activeLive++;
    let released = false;
    const local = process.env.NODE_ENV !== 'production' && !process.env.K_SERVICE
      && !req?.headers?.['x-forwarded-for'] && !req?.headers?.forwarded
      && ['127.0.0.1', '::1', '::ffff:127.0.0.1'].includes(req?.socket?.remoteAddress);
    return {
      ok: true,
      maxSessionMs: liveSessionMaxMs ?? (local ? LOCAL_LIVE_SESSION_MAX_MS : DEFAULT_LIVE_SESSION_MAX_MS),
      release() {
        if (released) return;
        released = true;
        activeLive = Math.max(0, activeLive - 1);
      },
    };
  }

  function recordFlashUsage(usage) {
    rollDayIfNeeded();
    const delta = estimateFlashCostUsd(usage);
    spentUsd += delta;
    return delta;
  }

  function recordLiveUsage(usage) {
    rollDayIfNeeded();
    const delta = estimateLiveUsageCostUsd(usage);
    spentUsd += delta;
    return delta;
  }

  function snapshot() {
    rollDayIfNeeded();
    return {
      day,
      spentUsd: Math.round(spentUsd * 10000) / 10000,
      dailyUsdCap,
      activeLive,
      maxConcurrentLive,
      liveSessionMaxMs: liveSessionMaxMs ?? DEFAULT_LIVE_SESSION_MAX_MS,
    };
  }

  return {
    checkBuild,
    acquireLive,
    recordFlashUsage,
    recordLiveUsage,
    snapshot,
  };
}
