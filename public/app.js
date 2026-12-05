// Dive inside — Studio Canvas host controller (Phase 3).
//
// Connects to the isolated card frame (/card.html) via same-origin postMessage,
// streams step-by-step 3D programs from Flash (via POST /api/build or Gemini
// Live's build_model tool), synchronizes Gemini Live voice turns to each 3D
// step via pace:'speech' (lineDue -> Live text turn -> first audio chunk =
// lineStarted -> turnComplete + playback idle = lineEnded), and drives the
// build timeline, Pause, Next, Rewind, and live curved pointer.

import { LiveAudioPlayer, MicCapture } from './live-audio.js';

const frame = document.getElementById('stage-frame');
const pointerOverlay = document.getElementById('pointer-overlay');
const pointerShadow = document.getElementById('pointer-shadow');
const pointerLine = document.getElementById('pointer-line');
const pointerOrigin = document.getElementById('pointer-origin');
const pointerRing = document.getElementById('pointer-ring');
const pointerTarget = document.getElementById('pointer-target');

const brandHome = document.getElementById('brand-home');
const crumbSep = document.getElementById('crumb-sep');
const crumbTrail = document.getElementById('crumb-trail');
const welcomeLayer = document.getElementById('welcome-layer');
const partChip = document.getElementById('part-chip');
const partChipName = document.getElementById('part-chip-name');
const partChipHint = document.getElementById('part-chip-hint');
const partChipClose = document.getElementById('part-chip-close');
const diveBtn = document.getElementById('dive-btn');

const timelineBar = document.getElementById('timeline-bar');
const timelineStepsEl = document.getElementById('timeline-steps');
const pauseBtn = document.getElementById('pause-btn');
const pauseLabel = document.getElementById('pause-label');
const nextBtn = document.getElementById('next-btn');
const nextLabel = document.getElementById('next-label');

const captionPillEl = document.getElementById('caption-pill');
const captionTextEl = document.getElementById('caption-text');
const walkthroughBtn = document.getElementById('walkthrough-btn');
const walkthroughLabel = document.getElementById('walkthrough-label');
const inlineError = document.getElementById('inline-error');
const askForm = document.getElementById('ask-form');
const questionInput = document.getElementById('question-input');
const sendBtn = document.getElementById('send-btn');
const talkBtn = document.getElementById('talk-btn');
const talkLabel = document.getElementById('talk-label');

const state = {
  stageReady: false,
  knownParts: [],
  stepPartsBefore: new Set(),
  captionText: '',
  activePart: null,
  selectedPart: null,
  anchor: null,
  walkthroughTimer: null,
  walkthroughIndex: -1,

  // Lesson & timeline playback state
  buildId: 0,
  buildAbort: null,
  isBuilding: false,
  streamDone: false,
  programSource: '',
  currentTopic: '',
  steps: [],
  depthStack: [], // [{ label, topic, context, programSource }]
  pendingDive: false,
  currentStepIdx: -1,
  stepOffset: 0,
  activeLineK: null,
  pendingLineDue: null,
  stepTimer: null,
  paused: false,
  rewoundAt: null,
  rewindStartedAt: null,
  lastRewindMs: null,
  lastFirstStepMs: null,
  buildStartedAt: null,
  stageFeedPausedForRewind: false,
  hasMultiStepLesson: false,
  liveDriven: false,
};

const live = {
  ws: null,
  connecting: null,
  ready: false,
  holding: null,
  modelBusy: false,
  transcriptBuf: '',
  needsTranscriptReset: false,
  activeBuildId: null,
  narratingStep: null, // { k, text, stepIdx, startedSent, turnCompleted, fallbackTimer }
  queuedStep: null,    // { k, text }
  pendingPartClick: null, // { part } tapped while the tutor was speaking; answered after that step
  interruptedTurn: false,
};

const audioPlayer = new LiveAudioPlayer({
  onFirstChunk() {
    if (live.narratingStep && !live.narratingStep.startedSent) {
      markLiveStepStarted();
    }
  },
  onIdle() {
    maybeCompleteLiveStep();
    maybeDispatchQueuedStep();
  },
});

const mic = new MicCapture({
  onChunk(base64Pcm16k) {
    if (live.holding && live.ready) {
      sendLive({ type: 'audio', data: base64Pcm16k });
    }
  },
});

function normalize(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function showNotice(message) {
  if (!message) {
    inlineError.hidden = true;
    inlineError.textContent = '';
    return;
  }
  inlineError.textContent = message;
  inlineError.hidden = false;
}

function shortScaleLabel(topic, context = '') {
  // A generic dive ("What's inside the X?") is labelled by the clicked part, so the
  // breadcrumb never borrows a word from the parent model named in the context.
  const diveMatch = String(topic || '').match(/^what's inside (?:the )?(.+?)\?$/i);
  if (diveMatch) {
    const part = diveMatch[1].trim();
    const label = part.charAt(0).toUpperCase() + part.slice(1);
    return label.length > 24 ? `${label.slice(0, 23)}…` : label;
  }
  const combined = `${String(topic || '')} ${String(context || '')}`.toLowerCase();
  if (/\badenine\b/.test(combined)) return 'Adenine';
  if (/\bthymine\b/.test(combined)) return 'Thymine';
  if (/\bguanine\b/.test(combined)) return 'Guanine';
  if (/\bcytosine\b/.test(combined)) return 'Cytosine';
  if (/\bmethane\b|\bch4\b/.test(combined)) return 'Methane';
  if (/\bdna\b|\bdouble helix\b|\bnucleus\b|\bnucleolus\b/.test(combined)) return 'DNA';
  if (/\bcell\b|\borganelle\b|\bmitochondri/.test(combined)) return 'Cell';
  if (/\bblood\b|\bcirculat|\bheart\b/.test(combined)) return 'Body';
  if (/\bgear|\btorque\b/.test(combined)) return 'Gears';
  const clean = String(topic || '').trim();
  if (!clean) return 'Model';
  return clean.length > 24 ? `${clean.slice(0, 23)}…` : clean;
}

function isBiologicalDiveTransition(prevLabel, nextLabel, context = '') {
  if (/dive|inside|zoom|made of/i.test(String(context || ''))) return true;
  const order = ['Body', 'Cell', 'DNA'];
  const bases = new Set(['Adenine', 'Thymine', 'Guanine', 'Cytosine']);
  const pIdx = order.indexOf(prevLabel);
  const nIdx = bases.has(nextLabel) ? 3 : order.indexOf(nextLabel);
  return pIdx >= 0 && nIdx > pIdx;
}

function buildSceneContextSummary() {
  if (!state.hasMultiStepLesson || !state.currentTopic) return '';
  const trail = state.depthStack.map(d => d.label).join(' -> ');
  const parts = [`Current 3D model on screen: ${state.currentTopic}.`];
  if (trail) parts.push(`Zoom trail: ${trail}.`);
  if (state.selectedPart) parts.push(`Currently selected part: ${state.selectedPart}.`);
  return parts.join(' ');
}

function renderBreadcrumbs() {
  if (!crumbTrail) return;
  if (state.depthStack.length === 0) {
    if (crumbSep) crumbSep.hidden = true;
    crumbTrail.hidden = true;
    crumbTrail.innerHTML = '';
    return;
  }
  if (crumbSep) crumbSep.hidden = false;
  crumbTrail.hidden = false;
  crumbTrail.innerHTML = '';

  state.depthStack.forEach((entry, idx) => {
    if (idx > 0) {
      const sep = document.createElement('span');
      sep.className = 'crumb-sep';
      sep.setAttribute('aria-hidden', 'true');
      sep.textContent = '›';
      crumbTrail.appendChild(sep);
    }
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = idx === state.depthStack.length - 1 ? 'crumb-btn is-current' : 'crumb-btn';
    btn.textContent = entry.label;
    if (idx < state.depthStack.length - 1) {
      btn.title = `Return to ${entry.label}`;
      btn.addEventListener('click', () => jumpToDepth(idx));
    }
    crumbTrail.appendChild(btn);
  });
}

function jumpToDepth(idx) {
  if (idx < 0 || idx >= state.depthStack.length - 1) return;
  const target = state.depthStack[idx];
  state.depthStack = state.depthStack.slice(0, idx + 1);
  renderBreadcrumbs();

  if (target.programSource) {
    clearStepTimer();
    clearLiveStepTimers();
    stopWalkthrough();
    clearSelection();
    audioPlayer.flush();
    showNotice('');

    state.currentTopic = target.topic;
    state.programSource = target.programSource;
    state.steps = parseSteps(target.programSource);
    state.streamDone = true;
    state.isBuilding = false;
    state.hasMultiStepLesson = true;
    state.stageFeedPausedForRewind = true;
    state.paused = true;
    state.activeLineK = null;
    state.pendingLineDue = null;
    live.narratingStep = null;
    live.queuedStep = null;
    live.pendingPartClick = null;

    const lastIdx = Math.max(0, state.steps.length - 1);
    state.currentStepIdx = lastIdx;
    state.rewoundAt = null;
    state.knownParts = [];

    const { w, h } = computeStageGeometry();
    const silentCode = state.steps.map(s => stripSayStatements(s.code)).join('\n');
    sendToStage({ type: 'clear' });
    sendToStage({ type: 'beginStream', w, h, pace: 'estimate', reduceMotion: true });
    sendToStage({ type: 'feed', code: silentCode, done: true });
    sendToStage({ type: 'finishNow' });

    const lastStep = state.steps[lastIdx];
    state.captionText = (lastStep && (lastStep.say || lastStep.title)) || target.label;
    renderCaption();
    renderTimeline();

    if (live.ready) {
      const summary = buildSceneContextSummary();
      if (summary) sendLive({ type: 'sceneContext', text: summary });
    }
    return;
  }

  buildTopic(target.topic, target.context);
}

function setBreadcrumb(label) {
  const clean = String(label || '').trim();
  if (!clean) {
    state.depthStack = [];
    renderBreadcrumbs();
    return;
  }
  state.depthStack = [{ label: shortScaleLabel(clean), topic: clean, context: '', programSource: '' }];
  renderBreadcrumbs();
}

function sendToStage(message) {
  if (!frame.contentWindow) return;
  frame.contentWindow.postMessage({ to: 'stage', message }, window.location.origin);
}

function sendToHost(payload) {
  if (!frame.contentWindow) return;
  frame.contentWindow.postMessage({ to: 'host', ...payload }, window.location.origin);
}

function computeStageGeometry() {
  const rect = frame.getBoundingClientRect();
  const w = Math.max(840, Math.round(rect.width || window.innerWidth));
  const h = Math.max(560, Math.round(rect.height || window.innerHeight));
  const fh = Math.round(h * 0.66);
  const fw = Math.min(Math.round(w * 0.72), Math.round(fh * 1.28));
  const x = Math.round((w - fw) / 2);
  const y = Math.round(h * 0.08);
  return { w, h, x, y, fw, fh };
}

function parseSteps(program) {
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

function stripSayStatements(code) {
  return String(code || '').replace(/\bsay\(\s*(['"])(?:\\.|(?!\1).)*\1\s*\)\s*;?/g, '');
}

function estimateStepMs(text) {
  const words = String(text || '')
    .trim()
    .split(/\s+/)
    .filter(Boolean).length;
  return Math.max(2600, Math.min(8200, Math.round((words / 2.4) * 1000 + 950)));
}

function clearStepTimer() {
  if (state.stepTimer != null) {
    window.clearTimeout(state.stepTimer);
    state.stepTimer = null;
  }
}

function clearLiveStepTimers() {
  if (live.narratingStep && live.narratingStep.fallbackTimer != null) {
    window.clearTimeout(live.narratingStep.fallbackTimer);
    live.narratingStep.fallbackTimer = null;
  }
}

// ------------------------------------------------------------------ Gemini Live WebSocket

function liveWsUrl() {
  const proto = window.location.protocol === 'https:' ? 'wss:' : 'ws:';
  return `${proto}//${window.location.host}/api/live`;
}

function sendLive(payload) {
  if (live.ws && live.ws.readyState === WebSocket.OPEN) {
    live.ws.send(JSON.stringify(payload));
    return true;
  }
  return false;
}

function closeLiveSession() {
  const pending = live.narratingStep || live.queuedStep;
  clearLiveStepTimers();
  live.holding = null;
  live.ready = false;
  live.modelBusy = false;
  live.interruptedTurn = false;
  live.narratingStep = null;
  live.queuedStep = null;
  live.pendingPartClick = null;
  live.connecting = null;
  mic.destroy();
  talkBtn.classList.remove('is-listening');
  talkLabel.textContent = 'Hold to talk';
  audioPlayer.flush();
  if (live.ws) {
    try {
      live.ws.close();
    } catch {
      // Ignore.
    }
    live.ws = null;
  }
  if (state.liveDriven) {
    state.liveDriven = false;
    if (pending) handleLineDue(pending.k, pending.text);
  }
}

function ensureLiveConnected() {
  if (live.ws && live.ws.readyState === WebSocket.OPEN && live.ready) {
    return Promise.resolve(true);
  }
  if (live.connecting) return live.connecting;

  live.connecting = new Promise((resolve, reject) => {
    const ws = new WebSocket(liveWsUrl());
    live.ws = ws;
    live.ready = false;

    const connectTimeout = window.setTimeout(() => {
      if (!live.ready) {
        try {
          ws.close();
        } catch {
          // Ignore.
        }
        reject(new Error('Voice tutor took too long to connect.'));
      }
    }, 10000);

    ws.addEventListener('message', event => {
      if (live.ws !== ws) return;
      let msg;
      try {
        msg = JSON.parse(String(event.data));
      } catch {
        return;
      }
      if (!msg || typeof msg !== 'object') return;

      if (msg.type === 'ready') {
        window.clearTimeout(connectTimeout);
        live.ready = true;
        live.connecting = null;
        const summary = buildSceneContextSummary();
        if (summary) {
          sendLive({ type: 'sceneContext', text: summary });
        }
        resolve(true);
        return;
      }

      handleLiveServerMessage(msg);
    });

    ws.addEventListener('error', () => {
      window.clearTimeout(connectTimeout);
      if (live.ws !== ws) return;
      if (!live.ready) {
        live.connecting = null;
        reject(new Error('Could not connect to the voice tutor.'));
      }
    });

    ws.addEventListener('close', () => {
      window.clearTimeout(connectTimeout);
      if (live.ws === ws) {
        if (!live.ready && live.holding) showNotice('Voice tutor session closed before connecting.');
        live.ws = null;
        closeLiveSession();
      }
      reject(new Error('Voice tutor session closed before connecting.'));
    });
  });

  return live.connecting;
}

function startLessonStream({ topic, context = '', liveDriven, isDive = false }) {
  clearStepTimer();
  clearLiveStepTimers();
  stopWalkthrough();
  showNotice('');

  const nextLabel = shortScaleLabel(topic, context);
  const prevTop = state.depthStack[state.depthStack.length - 1];
  const shouldPush =
    Boolean(prevTop) &&
    (isDive || state.pendingDive || isBiologicalDiveTransition(prevTop.label, nextLabel, context));
  state.pendingDive = false;

  if (shouldPush) {
    prevTop.programSource = state.programSource || prevTop.programSource;
    if (prevTop.label === nextLabel) {
      prevTop.topic = topic;
      prevTop.context = context;
      prevTop.programSource = '';
    } else {
      state.depthStack.push({ label: nextLabel, topic, context, programSource: '' });
    }
  } else {
    state.depthStack = [{ label: nextLabel, topic, context, programSource: '' }];
  }
  renderBreadcrumbs();
  clearSelection();
  if (welcomeLayer) welcomeLayer.hidden = true;
  if (captionPillEl) captionPillEl.hidden = false;
  questionInput.placeholder = 'Ask out loud or type a follow-up question…';

  state.currentTopic = String(topic || '').trim();
  state.knownParts = [];
  state.stepPartsBefore = new Set();
  state.programSource = '';
  state.steps = [];
  state.streamDone = false;
  state.currentStepIdx = -1;
  state.stepOffset = 0;
  state.activeLineK = null;
  state.pendingLineDue = null;
  state.paused = false;
  state.rewoundAt = null;
  state.stageFeedPausedForRewind = false;
  state.hasMultiStepLesson = true;
  state.liveDriven = Boolean(liveDriven);
  state.buildStartedAt = performance.now();
  state.lastFirstStepMs = null;

  live.narratingStep = null;
  live.queuedStep = null;
  live.pendingPartClick = null;

  if (!liveDriven || !live.transcriptBuf) {
    state.captionText = 'Building your 3D model step by step…';
    renderCaption();
  }
  renderTimeline();

  const { w, h } = computeStageGeometry();
  sendToStage({ type: 'beginStream', w, h, pace: 'speech', reduceMotion: false });
}

function handleLiveServerMessage(msg) {
  switch (msg.type) {
    case 'audio':
      if (mic.capturing) break;
      live.interruptedTurn = false;
      live.modelBusy = true;
      audioPlayer.push(msg.data, msg.sampleRate || 24000);
      break;

    case 'transcript':
      if (mic.capturing) break;
      if (typeof msg.text === 'string' && msg.text) {
        if (captionPillEl) captionPillEl.hidden = false;
        if (live.needsTranscriptReset) {
          live.transcriptBuf = '';
          live.needsTranscriptReset = false;
        }
        live.transcriptBuf += msg.text;
        state.captionText = live.transcriptBuf.trim();
        renderCaption();
        if (!state.selectedPart) {
          const mentioned = getMentionedPartsInOrder();
          if (mentioned.length > 0) {
            const latest = mentioned[mentioned.length - 1];
            if (normalize(latest) !== normalize(state.activePart)) {
              pointAtPart(latest, { select: false });
            }
          }
        }
      }
      break;

    case 'interrupted':
      live.interruptedTurn = true;
      live.needsTranscriptReset = true;
      interruptNarration();
      break;

    case 'turnComplete':
      // Live also completes the interrupted turn. That completion cannot
      // release a queued step while the learner's reply is still pending.
      if (live.interruptedTurn) {
        live.interruptedTurn = false;
        break;
      }
      if (msg.isIdle !== false) {
        live.modelBusy = false;
        live.needsTranscriptReset = true;
        if (live.narratingStep) {
          live.narratingStep.turnCompleted = true;
          maybeCompleteLiveStep();
          flushPendingPartClick();
        } else {
          maybeDispatchQueuedStep();
        }
      }
      break;

    case 'buildStart':
      live.activeBuildId = msg.buildId;
      state.isBuilding = true;
      startLessonStream({
        topic: msg.topic || '3D Model',
        context: msg.context || '',
        liveDriven: true,
      });
      break;

    case 'buildChunk':
      if (msg.buildId !== live.activeBuildId) return;
      state.programSource += msg.text || '';
      state.steps = parseSteps(state.programSource);
      renderTimeline();
      if (!state.stageFeedPausedForRewind) {
        sendToStage({ type: 'feed', code: state.programSource, done: false });
      }
      break;

    case 'buildDone':
      if (msg.buildId !== live.activeBuildId) return;
      state.streamDone = true;
      state.isBuilding = false;
      if (state.depthStack.length > 0) {
        state.depthStack[state.depthStack.length - 1].programSource = state.programSource;
      }
      renderTimeline();
      if (!state.stageFeedPausedForRewind) {
        sendToStage({ type: 'feed', code: state.programSource, done: true });
      }
      break;

    case 'buildError':
      state.isBuilding = false;
      showNotice(msg.message || 'Could not generate a 3D model right now.');
      break;

    case 'goAway':
      showNotice('Voice session will refresh soon — hold to talk anytime to reconnect.');
      break;

    case 'error':
      showNotice(msg.message || 'Voice tutor encountered an error.');
      break;
  }
}

function markLiveStepStarted() {
  const ns = live.narratingStep;
  if (!ns || ns.startedSent) return;
  ns.startedSent = true;
  if (ns.fallbackTimer != null) {
    window.clearTimeout(ns.fallbackTimer);
    ns.fallbackTimer = null;
  }
  sendToStage({ type: 'lineStarted', k: ns.k });
}

function maybeCompleteLiveStep() {
  const ns = live.narratingStep;
  if (!ns || !ns.turnCompleted) return;
  if (audioPlayer.isPlaying()) return;

  if (!ns.startedSent) markLiveStepStarted();
  clearLiveStepTimers();
  const endedK = ns.k;
  live.narratingStep = null;
  if (state.activeLineK === endedK) {
    state.activeLineK = null;
    sendToStage({ type: 'lineEnded', k: endedK });
  }
  renderTimeline();
}

function dispatchStepToLive(k, text) {
  if (!live.ready) {
    state.liveDriven = false;
    startTimerStepLine(k, text);
    return;
  }

  clearStepTimer();
  clearLiveStepTimers();
  stopWalkthrough();

  const stepIdx = state.stepOffset + k;
  state.pendingLineDue = null;
  state.activeLineK = k;
  state.currentStepIdx = stepIdx;
  state.stepPartsBefore = new Set(state.knownParts.map(normalize));

  state.activePart = null;
  state.anchor = null;
  sendToHost({ type: 'pointPart', name: null });
  pointerOverlay.classList.remove('is-visible');

  // Show the step text immediately until Live's spoken transcription streams in.
  live.transcriptBuf = '';
  state.captionText = String(text || '');
  renderCaption();
  const initialTarget = pickBestPartForCurrentCaption();
  if (initialTarget) pointAtPart(initialTarget, { select: false });
  renderTimeline();

  audioPlayer.beginTurn();
  live.modelBusy = true;

  const fallbackTimer = window.setTimeout(() => {
    if (live.narratingStep && live.narratingStep.k === k && !live.narratingStep.startedSent) {
      markLiveStepStarted();
    }
  }, 2400);

  live.narratingStep = {
    k,
    text,
    stepIdx,
    startedSent: false,
    turnCompleted: false,
    fallbackTimer,
  };

  const stepNum = stepIdx + 1;
  const isFinal =
    state.streamDone && state.steps.length > 0 && stepIdx === state.steps.length - 1;
  const prompt = isFinal
    ? `Step ${stepNum} (final step). Explain this in plain, everyday words in 1 to 2 short sentences (always explaining any technical term simply), then end by suggesting one specific next thing the learner should click, dive inside, or explore next: ${text}`
    : `Step ${stepNum}. Explain this in plain, everyday words in 1 to 2 short sentences, and explain any technical term simply: ${text}`;

  sendLive({ type: 'text', text: prompt });
}

function liveIsSpeaking() {
  return Boolean(live.narratingStep) || live.modelBusy || audioPlayer.isPlaying();
}

function sendPartClickToLive(part) {
  live.transcriptBuf = '';
  live.needsTranscriptReset = false;
  live.modelBusy = true;
  audioPlayer.beginTurn();
  sendLive({ type: 'partClick', part, currentTopic: state.currentTopic });
}

// A tap never cuts the tutor off (only the learner's voice does). It waits until
// the current step's speech has finished, then is answered before the next step.
function flushPendingPartClick() {
  if (!live.pendingPartClick || !live.ready || live.holding || live.interruptedTurn) return false;
  if (liveIsSpeaking()) return false;
  const { part } = live.pendingPartClick;
  live.pendingPartClick = null;
  sendPartClickToLive(part);
  return true;
}

function maybeDispatchQueuedStep() {
  if (flushPendingPartClick()) return;
  if (!live.queuedStep || state.paused || live.holding || live.interruptedTurn) return;
  if (live.modelBusy || audioPlayer.isPlaying() || live.narratingStep) return;
  const next = live.queuedStep;
  live.queuedStep = null;
  dispatchStepToLive(next.k, next.text);
}

// ------------------------------------------------------------------ UI rendering & pointer

function resetToWelcome() {
  if (state.buildAbort) {
    state.buildAbort.abort();
    state.buildAbort = null;
  }
  clearStepTimer();
  clearLiveStepTimers();
  stopWalkthrough();
  clearSelection();
  audioPlayer.flush();
  showNotice('');

  state.isBuilding = false;
  state.streamDone = false;
  state.programSource = '';
  state.currentTopic = '';
  state.steps = [];
  state.depthStack = [];
  state.pendingDive = false;
  state.currentStepIdx = -1;
  state.stepOffset = 0;
  state.activeLineK = null;
  state.pendingLineDue = null;
  state.paused = false;
  state.rewoundAt = null;
  state.hasMultiStepLesson = false;
  state.liveDriven = false;
  state.captionText = '';
  live.narratingStep = null;
  live.queuedStep = null;
  live.pendingPartClick = null;
  live.transcriptBuf = '';
  live.needsTranscriptReset = false;

  sendBtn.disabled = false;
  sendToStage({ type: 'clear' });
  setBreadcrumb('');
  if (welcomeLayer) welcomeLayer.hidden = false;
  if (captionPillEl) captionPillEl.hidden = true;
  timelineBar.hidden = true;
  questionInput.placeholder = 'Ask out loud or type a question…';
}

function renderTimeline() {
  if (!state.hasMultiStepLesson || state.steps.length === 0) {
    timelineBar.hidden = true;
    return;
  }
  timelineBar.hidden = false;
  timelineStepsEl.innerHTML = '';

  state.steps.forEach((step, idx) => {
    const chip = document.createElement('button');
    chip.type = 'button';
    chip.className = 'step-chip';
    chip.setAttribute('role', 'listitem');
    if (idx === state.currentStepIdx) chip.classList.add('is-active');
    else if (idx < state.currentStepIdx) chip.classList.add('is-done');
    chip.title = `Jump to step ${step.number}: ${step.title}`;

    const num = document.createElement('span');
    num.className = 'step-num';
    num.textContent = String(step.number || idx + 1);

    const label = document.createElement('span');
    label.textContent = step.title;

    chip.appendChild(num);
    chip.appendChild(label);
    chip.addEventListener('click', () => {
      rewindToStep(idx);
    });
    timelineStepsEl.appendChild(chip);
  });

  const atLastStep =
    state.streamDone &&
    state.steps.length > 0 &&
    state.currentStepIdx >= state.steps.length - 1 &&
    state.activeLineK === null &&
    state.pendingLineDue === null &&
    live.queuedStep === null &&
    state.rewoundAt === null;

  pauseBtn.classList.toggle('is-paused', state.paused);
  pauseLabel.textContent = state.paused ? 'Play' : 'Pause';
  pauseBtn.disabled = atLastStep && !state.paused;

  const hasNext =
    state.rewoundAt !== null
      ? state.rewoundAt + 1 < state.steps.length
      : state.pendingLineDue !== null ||
        live.queuedStep !== null ||
        state.activeLineK !== null ||
        state.currentStepIdx < state.steps.length - 1;

  nextBtn.disabled = !hasNext;
  nextLabel.textContent =
    state.activeLineK !== null && state.currentStepIdx >= state.steps.length - 1 && state.streamDone
      ? 'Finish'
      : 'Next';
}

function renderCaption() {
  const text = state.captionText;
  captionTextEl.innerHTML = '';

  const parts = [...state.knownParts].sort((a, b) => b.length - a.length);
  if (parts.length === 0) {
    captionTextEl.textContent = text;
    drawPointer();
    return;
  }

  const pattern = new RegExp(`\\b(${parts.map(escapeRegExp).join('|')})\\b`, 'gi');
  let cursor = 0;
  let match;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > cursor) {
      captionTextEl.appendChild(document.createTextNode(text.slice(cursor, match.index)));
    }
    const matchedText = match[0];
    const canonical =
      parts.find(p => normalize(p) === normalize(matchedText)) || matchedText;

    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'part-mention';
    btn.dataset.part = canonical;
    btn.textContent = matchedText;
    if (state.activePart && normalize(state.activePart) === normalize(canonical)) {
      btn.classList.add('is-active');
    }

    btn.addEventListener('mouseenter', () => {
      stopWalkthrough();
      pointAtPart(canonical, { select: false });
    });
    btn.addEventListener('focus', () => {
      stopWalkthrough();
      pointAtPart(canonical, { select: false });
    });
    btn.addEventListener('click', () => {
      stopWalkthrough();
      pointAtPart(canonical, { select: true });
    });

    captionTextEl.appendChild(btn);
    cursor = match.index + matchedText.length;
  }

  if (cursor < text.length) {
    captionTextEl.appendChild(document.createTextNode(text.slice(cursor)));
  }

  drawPointer();
}

function syncMentionHighlight() {
  const activeKey = normalize(state.activePart);
  for (const btn of captionTextEl.querySelectorAll('.part-mention')) {
    btn.classList.toggle('is-active', activeKey && normalize(btn.dataset.part) === activeKey);
  }
}

function findCaptionMentionElement(partName) {
  const key = normalize(partName);
  if (!key) return null;
  for (const btn of captionTextEl.querySelectorAll('.part-mention')) {
    if (normalize(btn.dataset.part) === key) return btn;
  }
  return null;
}

function drawPointer() {
  const anchor = state.anchor;
  if (!state.activePart || !anchor || !anchor.visible) {
    pointerOverlay.classList.remove('is-visible');
    return;
  }

  const shellRect = frame.getBoundingClientRect();
  const mentionEl = findCaptionMentionElement(state.activePart);
  const captionPill = document.getElementById('caption-pill');
  const endX = anchor.x;
  const endY = anchor.y;

  let startX;
  let startY;
  let c1x;
  let c1y;
  let c2x;
  let c2y;

  if (mentionEl && captionPill && !captionPill.hidden) {
    const mentionRect = mentionEl.getBoundingClientRect();
    const pillRect = captionPill.getBoundingClientRect();
    startX =
      Math.max(
        pillRect.left + 20,
        Math.min(pillRect.right - 20, mentionRect.left + mentionRect.width / 2),
      ) - shellRect.left;
    startY = pillRect.top - shellRect.top - 2;
    const dy = Math.abs(startY - endY);
    const lift = Math.max(48, Math.min(180, dy * 0.48));
    c1x = startX;
    c1y = startY - lift;
    c2x = endX;
    c2y = endY + lift * 0.55;
  } else if (!partChip.hidden) {
    const chipRect = partChip.getBoundingClientRect();
    startX = chipRect.left - shellRect.left - 2;
    startY = chipRect.top + chipRect.height / 2 - shellRect.top;
    const dx = Math.abs(startX - endX);
    const pull = Math.max(60, Math.min(180, dx * 0.45));
    c1x = startX - pull;
    c1y = startY;
    c2x = endX + pull * 0.5;
    c2y = endY;
  } else if (captionPill && !captionPill.hidden) {
    const pillRect = captionPill.getBoundingClientRect();
    startX = pillRect.left + pillRect.width / 2 - shellRect.left;
    startY = pillRect.top - shellRect.top - 2;
    const dy = Math.abs(startY - endY);
    const lift = Math.max(48, Math.min(180, dy * 0.48));
    c1x = startX;
    c1y = startY - lift;
    c2x = endX;
    c2y = endY + lift * 0.55;
  } else {
    pointerOverlay.classList.remove('is-visible');
    return;
  }

  const pathData = `M ${startX.toFixed(1)} ${startY.toFixed(1)} C ${c1x.toFixed(1)} ${c1y.toFixed(1)}, ${c2x.toFixed(1)} ${c2y.toFixed(1)}, ${endX.toFixed(1)} ${endY.toFixed(1)}`;
  pointerShadow.setAttribute('d', pathData);
  pointerLine.setAttribute('d', pathData);

  pointerOrigin.setAttribute('cx', startX.toFixed(1));
  pointerOrigin.setAttribute('cy', startY.toFixed(1));
  pointerRing.setAttribute('cx', endX.toFixed(1));
  pointerRing.setAttribute('cy', endY.toFixed(1));
  pointerTarget.setAttribute('cx', endX.toFixed(1));
  pointerTarget.setAttribute('cy', endY.toFixed(1));

  pointerOverlay.classList.add('is-visible');
}

function showPartChip(partName, hint) {
  if (!partName) {
    partChip.hidden = true;
    return;
  }
  partChipName.textContent = partName;
  partChipHint.textContent = hint || 'Clicked on 3D model · rotate or zoom freely';
  partChip.hidden = false;
}

function pointAtPart(partName, { select = false, hint = null } = {}) {
  state.activePart = partName || null;
  if (select) {
    state.selectedPart = partName || null;
    showPartChip(partName, hint);
  }
  syncMentionHighlight();
  sendToHost({ type: 'pointPart', name: state.activePart });
  drawPointer();
}

function clearSelection() {
  stopWalkthrough();
  state.selectedPart = null;
  state.activePart = null;
  state.anchor = null;
  showPartChip(null);
  syncMentionHighlight();
  sendToHost({ type: 'pointPart', name: null });
  pointerOverlay.classList.remove('is-visible');
}

function getMentionedPartsInOrder() {
  return Array.from(captionTextEl.querySelectorAll('.part-mention')).map(btn => btn.dataset.part);
}

function pickBestPartForCurrentCaption(newParts = []) {
  const mentioned = getMentionedPartsInOrder();
  const newSet = new Set(newParts.map(normalize));
  const newlyMentioned = mentioned.find(part => newSet.has(normalize(part)));
  if (newlyMentioned) return newlyMentioned;
  if (mentioned.length > 0) return mentioned[0];
  if (newParts.length > 0) return newParts[0];
  return null;
}

function stopWalkthrough() {
  if (state.walkthroughTimer != null) {
    window.clearInterval(state.walkthroughTimer);
    state.walkthroughTimer = null;
  }
  walkthroughBtn.classList.remove('is-playing');
  walkthroughLabel.textContent = 'Follow';
}

function startWalkthrough() {
  const sequence = getMentionedPartsInOrder();
  if (sequence.length === 0) return;

  stopWalkthrough();
  walkthroughBtn.classList.add('is-playing');
  walkthroughLabel.textContent = 'Stop';
  state.walkthroughIndex = 0;

  const step = () => {
    const part = sequence[state.walkthroughIndex % sequence.length];
    pointAtPart(part, { select: false });
    state.walkthroughIndex++;
  };

  step();
  state.walkthroughTimer = window.setInterval(step, 2200);
}

// ------------------------------------------------------------------ Step playback (Live + timer fallback)

function finishActiveLine() {
  clearStepTimer();
  clearLiveStepTimers();
  audioPlayer.flush();
  live.narratingStep = null;
  if (state.activeLineK === null) return;
  const endedK = state.activeLineK;
  state.activeLineK = null;
  sendToStage({ type: 'lineEnded', k: endedK });
  renderTimeline();
}

function startTimerStepLine(k, text) {
  clearStepTimer();
  stopWalkthrough();
  state.pendingLineDue = null;
  state.activeLineK = k;
  const stepIdx = state.stepOffset + k;
  state.currentStepIdx = stepIdx;
  state.stepPartsBefore = new Set(state.knownParts.map(normalize));

  state.activePart = null;
  state.anchor = null;
  sendToHost({ type: 'pointPart', name: null });
  pointerOverlay.classList.remove('is-visible');

  sendToStage({ type: 'lineStarted', k });

  state.captionText = String(text || '');
  renderCaption();

  const initialTarget = pickBestPartForCurrentCaption();
  if (initialTarget) {
    pointAtPart(initialTarget, { select: false });
  }

  renderTimeline();

  const durationMs = estimateStepMs(text);
  state.stepTimer = window.setTimeout(() => {
    if (!state.paused && state.activeLineK === k) {
      finishActiveLine();
    }
  }, durationMs);
}

function handleLineDue(k, text) {
  if (state.lastFirstStepMs === null && state.buildStartedAt != null) {
    state.lastFirstStepMs = Math.round(performance.now() - state.buildStartedAt);
  }
  if (state.paused) {
    state.pendingLineDue = { k, text };
    renderTimeline();
    return;
  }

  if (state.liveDriven && live.ready) {
    live.queuedStep = { k, text };
    maybeDispatchQueuedStep();
    if (live.queuedStep) renderTimeline();
    return;
  }

  startTimerStepLine(k, text);
}

function rewindToStep(targetIdx) {
  if (!state.hasMultiStepLesson || targetIdx < 0 || targetIdx >= state.steps.length) return;
  clearStepTimer();
  clearLiveStepTimers();
  stopWalkthrough();
  audioPlayer.flush();
  showNotice('');

  state.stageFeedPausedForRewind = true;
  state.paused = true;
  state.pendingLineDue = null;
  state.activeLineK = null;
  state.rewoundAt = targetIdx;
  state.currentStepIdx = targetIdx;
  state.rewindStartedAt = performance.now();
  live.narratingStep = null;
  live.queuedStep = null;
  live.pendingPartClick = null;

  state.knownParts = [];
  state.stepPartsBefore = new Set();
  state.selectedPart = null;
  state.activePart = null;
  state.anchor = null;
  showPartChip(null);
  sendToHost({ type: 'pointPart', name: null });
  pointerOverlay.classList.remove('is-visible');

  const { w, h } = computeStageGeometry();
  const silentCode = state.steps
    .slice(0, targetIdx + 1)
    .map(step => stripSayStatements(step.code))
    .join('\n');

  sendToStage({ type: 'clear' });
  sendToStage({ type: 'beginStream', w, h, pace: 'estimate', reduceMotion: true });
  sendToStage({ type: 'feed', code: silentCode, done: true });
  sendToStage({ type: 'finishNow' });

  const targetStep = state.steps[targetIdx];
  state.captionText = targetStep.say || targetStep.title;
  renderCaption();
  renderTimeline();
}

function resumeFromRewind() {
  if (state.rewoundAt === null) return false;
  const nextIdx = state.rewoundAt + 1;
  if (nextIdx >= state.steps.length) {
    state.rewoundAt = null;
    state.paused = false;
    renderTimeline();
    return false;
  }

  state.rewoundAt = null;
  state.paused = false;
  state.stepOffset = nextIdx;
  state.pendingLineDue = null;
  state.activeLineK = null;
  live.narratingStep = null;
  live.queuedStep = null;
  live.pendingPartClick = null;

  const remainingCode = state.steps
    .slice(nextIdx)
    .map(step => step.code)
    .join('\n');

  sendToStage({ type: 'continueStream', pace: 'speech', reduceMotion: false });
  sendToStage({ type: 'feed', code: remainingCode, done: state.streamDone });
  renderTimeline();
  return true;
}

function togglePause() {
  if (!state.hasMultiStepLesson) return;
  if (state.paused) {
    if (state.rewoundAt !== null) {
      resumeFromRewind();
      return;
    }
    state.paused = false;
    if (state.pendingLineDue) {
      const pending = state.pendingLineDue;
      state.pendingLineDue = null;
      handleLineDue(pending.k, pending.text);
      return;
    }
    if (live.queuedStep) {
      maybeDispatchQueuedStep();
      renderTimeline();
      return;
    }
    if (state.activeLineK !== null && !state.liveDriven) {
      const k = state.activeLineK;
      state.stepTimer = window.setTimeout(() => {
        if (!state.paused && state.activeLineK === k) finishActiveLine();
      }, 1500);
    }
    renderTimeline();
    return;
  }

  state.paused = true;
  clearStepTimer();
  // Keep playback and its idle callback alive. Pause holds the next line.
  renderTimeline();
}

function nextStep() {
  if (!state.hasMultiStepLesson) return;
  stopWalkthrough();

  if (state.rewoundAt !== null) {
    resumeFromRewind();
    return;
  }
  if (state.pendingLineDue) {
    state.paused = false;
    const pending = state.pendingLineDue;
    state.pendingLineDue = null;
    handleLineDue(pending.k, pending.text);
    return;
  }
  if (live.queuedStep) {
    state.paused = false;
    audioPlayer.flush();
    live.modelBusy = false;
    maybeDispatchQueuedStep();
    return;
  }
  if (state.activeLineK !== null) {
    state.paused = false;
    finishActiveLine();
    return;
  }
  if (state.currentStepIdx + 1 < state.steps.length) {
    rewindToStep(state.currentStepIdx + 1);
  }
}

async function buildTopic(topic, context = '', { isDive = false } = {}) {
  const cleanTopic = String(topic || '').trim();
  if (!cleanTopic) return;

  // If a Live voice session is already open, route typed/chip prompts through Live
  // so the tutor narrates the new model aloud too.
  if (live.ready) {
    audioPlayer.unlock();
    audioPlayer.flush();
    clearLiveStepTimers();
    live.narratingStep = null;
    live.queuedStep = null;
    live.pendingPartClick = null;
    live.transcriptBuf = '';
    live.needsTranscriptReset = false;
    live.modelBusy = true;
    state.pendingDive = Boolean(isDive);
    questionInput.value = '';
    showNotice('');
    if (isDive) {
      sendLive({ type: 'dive', topic: cleanTopic, context });
    } else {
      const prompt = context ? `${cleanTopic} (${context})` : cleanTopic;
      sendLive({ type: 'text', text: prompt });
    }
    return;
  }

  if (state.buildAbort) {
    state.buildAbort.abort();
    state.buildAbort = null;
  }
  clearStepTimer();
  stopWalkthrough();
  showNotice('');

  const buildId = ++state.buildId;
  const controller = new AbortController();
  state.buildAbort = controller;
  state.isBuilding = true;
  sendBtn.disabled = true;

  let response;
  try {
    response = await fetch('/api/build', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: cleanTopic, context }),
      signal: controller.signal,
    });
  } catch (err) {
    if (buildId !== state.buildId) return;
    state.isBuilding = false;
    sendBtn.disabled = false;
    if (err?.name !== 'AbortError') {
      showNotice('Could not reach the server. Keeping your draft ready.');
    }
    return;
  }

  if (buildId !== state.buildId) return;

  if (!response.ok || !response.body) {
    let errorMsg = 'Could not build a 3D model right now. Keeping your draft ready.';
    try {
      const payload = await response.json();
      if (payload && payload.error) errorMsg = payload.error;
    } catch {
      // Keep fallback message.
    }
    state.isBuilding = false;
    sendBtn.disabled = false;
    showNotice(errorMsg);
    return;
  }

  questionInput.value = '';
  startLessonStream({ topic: cleanTopic, context, liveDriven: false, isDive });

  const reader = response.body.getReader();
  const decoder = new TextDecoder();

  try {
    while (true) {
      const { value, done } = await reader.read();
      if (buildId !== state.buildId) {
        reader.cancel().catch(() => {});
        return;
      }
      if (done) break;
      const chunk = decoder.decode(value, { stream: true });
      if (!chunk) continue;
      state.programSource += chunk;
      state.steps = parseSteps(state.programSource);
      renderTimeline();
      if (!state.stageFeedPausedForRewind) {
        sendToStage({ type: 'feed', code: state.programSource, done: false });
      }
    }

    const tail = decoder.decode();
    if (tail) {
      state.programSource += tail;
      state.steps = parseSteps(state.programSource);
    }
    state.streamDone = true;
    state.isBuilding = false;
    sendBtn.disabled = false;
    if (state.depthStack.length > 0) {
      state.depthStack[state.depthStack.length - 1].programSource = state.programSource;
    }
    renderTimeline();

    if (!state.stageFeedPausedForRewind) {
      sendToStage({ type: 'feed', code: state.programSource, done: true });
    }
  } catch (err) {
    if (buildId !== state.buildId) return;
    state.isBuilding = false;
    state.streamDone = true;
    sendBtn.disabled = false;
    if (err?.name !== 'AbortError') {
      showNotice('The model stream was interrupted. Please try again.');
    }
  }
}

// ------------------------------------------------------------------ Hold-to-Talk (Space / Mic)

function interruptNarration() {
  audioPlayer.flush();
  clearLiveStepTimers();
  if (live.narratingStep) {
    const k = live.narratingStep.k;
    live.narratingStep = null;
    if (state.activeLineK === k) {
      state.activeLineK = null;
      sendToStage({ type: 'lineEnded', k });
    }
  }
  // The stage requests each line once. A delayed interruption can arrive
  // after the next line is already queued.
  live.transcriptBuf = '';
  renderTimeline();
}

async function startTalking() {
  if (live.holding) return;
  const hold = { started: false };
  live.holding = hold;
  showNotice('');
  talkBtn.classList.add('is-listening');
  talkLabel.textContent = 'Connecting…';

  try {
    audioPlayer.unlock();
    await Promise.all([ensureLiveConnected(), mic.prepare()]);
    if (live.holding !== hold) return;
    if (!sendLive({ type: 'activityStart' })) throw new Error('Voice tutor disconnected.');
    hold.started = true;
    live.pendingPartClick = null;
    interruptNarration();
    talkLabel.textContent = 'Listening…';
    mic.start();
  } catch (err) {
    if (live.holding !== hold) return;
    stopTalking();
    mic.destroy();
    showNotice(err?.message || 'Could not start microphone or voice tutor.');
  }
}

function stopTalking() {
  const hold = live.holding;
  if (!hold) return;
  live.holding = null;
  mic.stop();
  talkBtn.classList.remove('is-listening');
  talkLabel.textContent = 'Hold to talk';
  if (!hold.started) {
    mic.destroy();
    maybeDispatchQueuedStep();
  } else if (live.ready) {
    live.modelBusy = true;
    live.transcriptBuf = '';
    audioPlayer.beginTurn();
    sendLive({ type: 'activityEnd' });
  }
}

// Public hook for inspection & Phase 4 interactions
window.DiveInsideUI = {
  buildTopic,
  rewindToStep,
  nextStep,
  togglePause,
  resetToWelcome,
  closeLiveSession,
  setTutorCaption(text) {
    if (captionPillEl) captionPillEl.hidden = false;
    state.captionText = String(text || '');
    renderCaption();
    const mentioned = getMentionedPartsInOrder();
    if (mentioned.length > 0) {
      pointAtPart(mentioned[mentioned.length - 1], { select: false });
    }
  },
  pointAtPart(name) {
    pointAtPart(name, { select: false });
  },
  getState() {
    return {
      stepCount: state.steps.length,
      steps: state.steps.map(s => ({ number: s.number, title: s.title, say: s.say })),
      currentStepIdx: state.currentStepIdx,
      paused: state.paused,
      streamDone: state.streamDone,
      liveReady: live.ready,
      liveDriven: state.liveDriven,
      depthTrail: state.depthStack.map(d => d.label),
      knownParts: [...state.knownParts],
      activePart: state.activePart,
      lastFirstStepMs: state.lastFirstStepMs,
      lastRewindMs: state.lastRewindMs,
    };
  },
};

// Stage & host bridge messages
window.addEventListener('message', event => {
  if (event.origin !== window.location.origin || event.source !== frame.contentWindow) return;
  const payload = event.data;
  if (!payload || typeof payload !== 'object') return;

  if (payload.from === 'stage' && payload.message) {
    const msg = payload.message;
    if (msg.type === 'ready' && !state.stageReady) {
      state.stageReady = true;
      return;
    }
    if (msg.type === 'lineDue') {
      handleLineDue(msg.k, msg.text);
      return;
    }
    if (msg.type === 'figurePart' && msg.text) {
      stopWalkthrough();
      showNotice('');
      const waitForStep = live.ready && liveIsSpeaking();
      pointAtPart(msg.text, {
        select: true,
        hint: !live.ready
          ? "Clicked · press What's inside? or hold Space to ask"
          : waitForStep
            ? 'Selected · the tutor will answer after this step'
            : "Clicked · press What's inside? to zoom in",
      });
      if (live.ready) {
        audioPlayer.unlock();
        live.pendingPartClick = { part: msg.text };
        flushPendingPartClick();
      }
      return;
    }
    if (msg.type === 'finished' || msg.type === 'programRan' || msg.type === 'done' || msg.type === 'settled') {
      if (state.rewindStartedAt !== null && (msg.type === 'finished' || msg.type === 'programRan')) {
        state.lastRewindMs = Math.round(performance.now() - state.rewindStartedAt);
        state.rewindStartedAt = null;
      }
      sendToHost({ type: 'requestParts' });
      renderTimeline();
      return;
    }
    if (msg.type === 'error' && (msg.text || msg.message)) {
      showNotice(msg.text || msg.message);
    }
    return;
  }

  if (payload.from === 'host') {
    if (payload.type === 'partsList' && Array.isArray(payload.parts)) {
      const prevSet = new Set(state.knownParts.map(normalize));
      const addedParts = payload.parts.filter(p => !prevSet.has(normalize(p)));
      state.knownParts = payload.parts;
      renderCaption();

      if (payload.parts.length > 0 && state.hasMultiStepLesson && !state.selectedPart) {
        const stepNewParts = payload.parts.filter(p => !state.stepPartsBefore.has(normalize(p)));
        const preferred = pickBestPartForCurrentCaption(addedParts.length > 0 ? addedParts : stepNewParts);
        if (preferred && (!state.activePart || addedParts.length > 0)) {
          pointAtPart(preferred, { select: false });
        }
      }
      return;
    }

    if (payload.type === 'partAnchor') {
      if (state.activePart && normalize(payload.name) === normalize(state.activePart)) {
        state.anchor = payload;
        drawPointer();
      }
    }
  }
});

pauseBtn.addEventListener('click', togglePause);
nextBtn.addEventListener('click', nextStep);

if (brandHome) {
  brandHome.addEventListener('click', resetToWelcome);
}

for (const chip of document.querySelectorAll('[data-starter]')) {
  chip.addEventListener('click', () => {
    const topic = chip.dataset.starter;
    if (topic) buildTopic(topic);
  });
}

walkthroughBtn.addEventListener('click', () => {
  if (state.walkthroughTimer != null) stopWalkthrough();
  else startWalkthrough();
});

partChipClose.addEventListener('click', clearSelection);

// Works for any part of any model: the page only names the clicked part and
// the model it belongs to. The builder prompt decides what is one scale down.
function resolveDiveTarget(partName) {
  const parent = state.currentTopic ? ` of the current 3D model (${state.currentTopic})` : ' of the current 3D model';
  return {
    topic: `What's inside the ${partName}?`,
    context: `Learner clicked "What's inside?" on the ${partName}${parent}. Build what is physically inside the ${partName}, one scale down.`,
  };
}

diveBtn.addEventListener('click', () => {
  const part = state.selectedPart || state.activePart;
  if (!part) return;
  const { topic, context } = resolveDiveTarget(part);
  buildTopic(topic, context, { isDive: true });
});

talkBtn.addEventListener('pointerdown', event => {
  event.preventDefault();
  startTalking();
});
talkBtn.addEventListener('pointerup', stopTalking);
talkBtn.addEventListener('pointercancel', stopTalking);
talkBtn.addEventListener('pointerleave', () => {
  if (live.holding) stopTalking();
});

window.addEventListener('keydown', event => {
  if (event.code === 'Space' && !event.repeat && document.activeElement !== questionInput) {
    event.preventDefault();
    startTalking();
  }
});

window.addEventListener('keyup', event => {
  if (event.code === 'Space' && live.holding) {
    event.preventDefault();
    stopTalking();
  }
});

window.addEventListener('blur', stopTalking);
document.addEventListener('visibilitychange', () => {
  if (document.hidden) stopTalking();
});
window.addEventListener('pagehide', closeLiveSession);

askForm.addEventListener('submit', event => {
  event.preventDefault();
  const q = questionInput.value.trim();
  if (!q) return;
  buildTopic(q);
});

window.addEventListener('resize', () => {
  drawPointer();
});

renderCaption();
