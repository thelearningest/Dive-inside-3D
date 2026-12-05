// Dive inside — Studio Canvas host controller (Phase 2).
//
// Connects to the isolated card frame (/card.html) via same-origin postMessage,
// streams step-by-step 3D programs from POST /api/build into OpenClicky's stage,
// drives step synchronization, timeline chips, Pause, Next, and Rewind, and
// links spoken/displayed caption terms directly to live 3D part anchors.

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

  // Phase 2 lesson & timeline playback state
  buildId: 0,
  buildAbort: null,
  isBuilding: false,
  streamDone: false,
  programSource: '',
  steps: [],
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
  stageFeedPausedForRewind: false,
  hasMultiStepLesson: false,

  // A question sent but not yet on stage: { label, startedAt, streaming, ticker }.
  pending: null,
  // The last question, for Try again and for putting a draft back on failure.
  lastAsk: null,
};

// Gemini can take a long time before its first token. Say so at SLOW_NOTE_MS, give up at GIVE_UP_MS.
const SLOW_NOTE_MS = 15000;
const GIVE_UP_MS = 45000;

function normalize(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function setStatus() {
  // Top-right status pill removed per Direction A; keep hook as no-op for callers.
}

function showNotice(message, action = null) {
  if (!message) {
    inlineError.hidden = true;
    inlineError.textContent = '';
    return;
  }
  inlineError.textContent = message;
  if (action) {
    const btn = document.createElement('button');
    btn.type = 'button';
    btn.className = 'notice-action';
    btn.textContent = action.label;
    btn.addEventListener('click', () => {
      showNotice('');
      action.onClick();
    });
    inlineError.append(' ', btn);
  }
  inlineError.hidden = false;
}

// While a question is being built and the box is empty, the send button stops the build.
// Typing turns it back into Send, so Enter always does something.
function updateSendButton() {
  const stopMode = state.isBuilding && !questionInput.value.trim();
  sendBtn.disabled = false;
  sendBtn.classList.toggle('is-stop', stopMode);
  sendBtn.setAttribute('aria-label', stopMode ? 'Stop building' : 'Send question');
}

function renderPending() {
  const pending = state.pending;
  if (!pending) return;
  const elapsedMs = performance.now() - pending.startedAt;
  const seconds = Math.floor(elapsedMs / 1000);
  const slow = !pending.streaming && elapsedMs >= SLOW_NOTE_MS ? 'Gemini is slow right now. ' : '';
  const verb = pending.streaming ? 'Drawing' : 'Writing';

  captionTextEl.innerHTML = '';
  const echo = document.createElement('span');
  echo.className = 'ask-echo';
  echo.textContent = pending.label;
  const progress = document.createElement('span');
  progress.className = 'ask-progress';
  progress.textContent = `${slow}${verb} step 1… ${seconds}s`;
  captionTextEl.append(echo, progress);
  pointerOverlay.classList.remove('is-visible');
}

function stopPending() {
  if (!state.pending) return;
  window.clearInterval(state.pending.ticker);
  state.pending = null;
  if (captionPillEl) captionPillEl.classList.remove('is-pending');
}

function startPending(label) {
  stopPending();
  state.pending = {
    label,
    startedAt: performance.now(),
    streaming: false,
    ticker: window.setInterval(() => {
      if (!state.pending) return;
      if (!state.pending.streaming && performance.now() - state.pending.startedAt >= GIVE_UP_MS) {
        cancelBuild('timeout');
        return;
      }
      renderPending();
    }, 1000),
  };
  if (welcomeLayer) welcomeLayer.hidden = true;
  if (captionPillEl) {
    captionPillEl.hidden = false;
    captionPillEl.classList.add('is-pending');
  }
  renderPending();
}

function cancelBuild(why = 'stopped') {
  const controller = state.buildAbort;
  if (!controller) return;
  controller.why = why;
  state.buildAbort = null;
  controller.abort();
}

// A build ended before anything reached the stage: put the previous view and the draft back.
function failBuild(message) {
  stopPending();
  state.isBuilding = false;
  state.buildAbort = null;
  const ask = state.lastAsk;
  if (ask && ask.draft && !questionInput.value.trim()) questionInput.value = ask.draft;
  if (state.hasMultiStepLesson) {
    // The old lesson was held while waiting: leave it paused so Play or Next carries on.
    if (state.pendingLineDue) state.paused = true;
    renderCaption();
    renderTimeline();
  } else {
    if (welcomeLayer) welcomeLayer.hidden = false;
    if (captionPillEl) captionPillEl.hidden = true;
  }
  updateSendButton();
  if (message && ask) {
    showNotice(message, { label: 'Try again', onClick: () => buildTopic(ask.topic, ask.context) });
  } else if (message) {
    showNotice(message);
  }
}

function setBreadcrumb(label) {
  if (!crumbTrail) return;
  const clean = String(label || '').trim();
  if (!clean) {
    if (crumbSep) crumbSep.hidden = true;
    crumbTrail.hidden = true;
    crumbTrail.innerHTML = '';
    return;
  }
  const shortLabel = clean.length > 30 ? `${clean.slice(0, 29)}…` : clean;
  if (crumbSep) crumbSep.hidden = false;
  crumbTrail.hidden = false;
  crumbTrail.innerHTML = '';
  const btn = document.createElement('button');
  btn.type = 'button';
  btn.className = 'crumb-btn is-current';
  btn.textContent = shortLabel;
  crumbTrail.appendChild(btn);
}

function resetToWelcome() {
  cancelBuild();
  stopPending();
  clearStepTimer();
  stopWalkthrough();
  clearSelection();
  showNotice('');
  state.isBuilding = false;
  state.streamDone = false;
  state.programSource = '';
  state.steps = [];
  state.currentStepIdx = -1;
  state.stepOffset = 0;
  state.activeLineK = null;
  state.pendingLineDue = null;
  state.paused = false;
  state.rewoundAt = null;
  state.hasMultiStepLesson = false;
  state.captionText = '';
  updateSendButton();
  sendToStage({ type: 'clear' });
  setBreadcrumb('');
  if (welcomeLayer) welcomeLayer.hidden = false;
  if (captionPillEl) captionPillEl.hidden = true;
  timelineBar.hidden = true;
  questionInput.placeholder = 'Ask out loud or type a question…';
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
  // About 2.4 words/sec plus a short visual beat so each step reads comfortably.
  return Math.max(2600, Math.min(8200, Math.round((words / 2.4) * 1000 + 950)));
}

function clearStepTimer() {
  if (state.stepTimer != null) {
    window.clearTimeout(state.stepTimer);
    state.stepTimer = null;
  }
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
    state.rewoundAt === null;

  pauseBtn.classList.toggle('is-paused', state.paused);
  pauseLabel.textContent = state.paused ? 'Play' : 'Pause';
  pauseBtn.disabled = atLastStep && !state.paused;

  const hasNext =
    state.rewoundAt !== null
      ? state.rewoundAt + 1 < state.steps.length
      : state.pendingLineDue !== null ||
        state.activeLineK !== null ||
        state.currentStepIdx < state.steps.length - 1;

  nextBtn.disabled = !hasNext;
  nextLabel.textContent =
    state.activeLineK !== null && state.currentStepIdx >= state.steps.length - 1 && state.streamDone
      ? 'Finish'
      : 'Next';
}

function renderCaption() {
  // A question still waiting for its first step keeps the "You asked" caption, even if
  // the stage reports parts from the previous model meanwhile.
  if (state.pending) {
    renderPending();
    return;
  }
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

  if (mentionEl && captionPill) {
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
  } else if (captionPill) {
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

// ------------------------------------------------------------------ Phase 2 step playback

function finishActiveLine() {
  clearStepTimer();
  if (state.activeLineK === null) return;
  const endedK = state.activeLineK;
  state.activeLineK = null;
  sendToStage({ type: 'lineEnded', k: endedK });
  renderTimeline();
}

function startStageLine(k, text) {
  clearStepTimer();
  stopWalkthrough();
  state.pendingLineDue = null;
  state.activeLineK = k;
  const stepIdx = state.stepOffset + k;
  state.currentStepIdx = stepIdx;
  state.stepPartsBefore = new Set(state.knownParts.map(normalize));

  // Clear previous pointer lock until this step's part appears or matches.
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

  const totalLabel = state.steps.length > 0 ? ` of ${state.steps.length}` : '';
  setStatus(`Step ${stepIdx + 1}${totalLabel}`, 'building');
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
  // The previous lesson's next line, while a new question waits for Gemini: hold it, so the
  // "You asked" caption stays. If the new question fails, the old lesson resumes from here.
  if (state.pending && !state.pending.streaming) {
    state.pendingLineDue = { k, text };
    return;
  }
  stopPending();
  if (state.paused) {
    state.pendingLineDue = { k, text };
    renderTimeline();
    return;
  }
  startStageLine(k, text);
}

function rewindToStep(targetIdx) {
  if (!state.hasMultiStepLesson || targetIdx < 0 || targetIdx >= state.steps.length) return;
  clearStepTimer();
  stopWalkthrough();
  showNotice('');

  state.stageFeedPausedForRewind = true;
  state.paused = true;
  state.pendingLineDue = null;
  state.activeLineK = null;
  state.rewoundAt = targetIdx;
  state.currentStepIdx = targetIdx;
  state.rewindStartedAt = performance.now();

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
  setStatus(`Step ${targetIdx + 1} of ${state.steps.length} · paused`, 'ready');
  renderTimeline();
}

function resumeFromRewind() {
  if (state.rewoundAt === null) return false;
  const nextIdx = state.rewoundAt + 1;
  if (nextIdx >= state.steps.length) {
    state.rewoundAt = null;
    state.paused = false;
    setStatus('Ready', 'ready');
    renderTimeline();
    return false;
  }

  state.rewoundAt = null;
  state.paused = false;
  state.stepOffset = nextIdx;
  state.pendingLineDue = null;
  state.activeLineK = null;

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
      startStageLine(pending.k, pending.text);
      return;
    }
    if (state.activeLineK !== null) {
      const k = state.activeLineK;
      setStatus(`Step ${state.currentStepIdx + 1} of ${state.steps.length}`, 'building');
      state.stepTimer = window.setTimeout(() => {
        if (!state.paused && state.activeLineK === k) finishActiveLine();
      }, 1500);
    }
    renderTimeline();
    return;
  }

  state.paused = true;
  clearStepTimer();
  setStatus('Paused', 'ready');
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
    startStageLine(pending.k, pending.text);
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

async function buildTopic(topic, context = '') {
  const cleanTopic = String(topic || '').trim();
  if (!cleanTopic) return;

  // A new question replaces one still building.
  cancelBuild('replaced');
  clearStepTimer();
  stopWalkthrough();
  showNotice('');

  const buildId = ++state.buildId;
  const controller = new AbortController();
  state.buildAbort = controller;
  state.isBuilding = true;
  state.buildStartedAt = performance.now();
  state.lastFirstStepMs = null;

  // Acknowledge at once: echo the question, start the timer, empty the box (kept as a draft for failures).
  const typed = questionInput.value.trim();
  state.lastAsk = { topic: cleanTopic, context, draft: typed === cleanTopic ? typed : '' };
  questionInput.value = '';
  startPending(`You asked: ${cleanTopic}`);
  updateSendButton();

  const abortedMessage = () =>
    controller.why === 'timeout'
      ? `Gemini didn't answer within ${GIVE_UP_MS / 1000} seconds. Your question is back in the box.`
      : null;

  let response;
  try {
    // The server sends headers with the program's first chunk, so this waits for Gemini's first token.
    response = await fetch('/api/build', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ topic: cleanTopic, context }),
      signal: controller.signal,
    });
  } catch (err) {
    if (buildId !== state.buildId) return;
    failBuild(err?.name === 'AbortError' ? abortedMessage() : 'Could not reach the server.');
    return;
  }

  if (buildId !== state.buildId) return;

  if (!response.ok || !response.body) {
    let errorMsg = 'Could not build a 3D model right now.';
    try {
      const payload = await response.json();
      if (payload && payload.error) errorMsg = payload.error;
    } catch {
      // Keep fallback message.
    }
    failBuild(errorMsg);
    return;
  }

  // The program has started arriving: reset the stage for the new lesson.
  if (state.pending) {
    state.pending.streaming = true;
    renderPending();
  }
  setBreadcrumb(cleanTopic);
  clearSelection();
  if (welcomeLayer) welcomeLayer.hidden = true;
  if (captionPillEl) captionPillEl.hidden = false;
  questionInput.placeholder = 'Ask out loud or type a follow-up question…';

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
  state.captionText = '';
  renderCaption();
  renderTimeline();

  const { w, h } = computeStageGeometry();
  sendToStage({ type: 'beginStream', w, h, pace: 'speech', reduceMotion: false });
  setStatus('Building step 1…', 'building');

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
    state.buildAbort = null;
    updateSendButton();
    renderTimeline();

    if (!state.stageFeedPausedForRewind) {
      sendToStage({ type: 'feed', code: state.programSource, done: true });
    }
  } catch (err) {
    if (buildId !== state.buildId) return;
    // Stopped or cut off part way: keep the steps that arrived and let the stage finish them.
    state.isBuilding = false;
    state.streamDone = true;
    state.buildAbort = null;
    updateSendButton();
    renderTimeline();
    if (!state.stageFeedPausedForRewind) {
      sendToStage({ type: 'feed', code: state.programSource, done: true });
    }
    if (err?.name !== 'AbortError') {
      showNotice('The model stream was interrupted.', {
        label: 'Try again',
        onClick: () => buildTopic(cleanTopic, context),
      });
    }
  }
}

// Public hook so Phase 3/4 Live captions & tools can drive and inspect the stage cleanly.
window.DiveInsideUI = {
  buildTopic,
  rewindToStep,
  nextStep,
  togglePause,
  setTutorCaption(text) {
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
      pointAtPart(msg.text, {
        select: true,
        hint: 'Clicked on 3D model · voice Q&A connects in Phase 4',
      });
      return;
    }
    // Normally the first lineDue ends the waiting caption. A program with no say() lines never sends one.
    if (msg.type === 'programRan' && state.pending && state.streamDone && !msg.lines) {
      if (state.steps.length > 0) {
        stopPending();
        state.captionText = state.steps[0].title;
        renderCaption();
      } else {
        failBuild("Gemini's answer had nothing to draw.");
      }
    }
    if (msg.type === 'finished' || msg.type === 'programRan' || msg.type === 'done' || msg.type === 'settled') {
      if (state.rewindStartedAt !== null && (msg.type === 'finished' || msg.type === 'programRan')) {
        state.lastRewindMs = Math.round(performance.now() - state.rewindStartedAt);
        state.rewindStartedAt = null;
      }
      if (msg.type === 'finished' && state.rewoundAt === null && !state.paused && state.activeLineK === null) {
        setStatus('Ready', 'ready');
      }
      sendToHost({ type: 'requestParts' });
      renderTimeline();
      return;
    }
    if (msg.type === 'error' && (msg.text || msg.message)) {
      setStatus('Stage warning', 'ready');
      showNotice(msg.text || msg.message);
    }
    return;
  }

  if (payload.from === 'host') {
    if (payload.type === 'partsList' && Array.isArray(payload.parts)) {
      const prevSet = new Set(state.knownParts.map(normalize));
      const addedParts = payload.parts.filter(p => !prevSet.has(normalize(p)));
      const hadParts = state.knownParts.length > 0;
      state.knownParts = payload.parts;
      renderCaption();

      if (payload.parts.length > 0) {
        if (!state.hasMultiStepLesson) {
          setStatus('Ready', 'ready');
          if (!hadParts && !state.activePart) {
            const mentioned = getMentionedPartsInOrder();
            if (mentioned.length > 0) {
              pointAtPart(mentioned[0], { select: false });
            }
          }
        } else if (!state.selectedPart) {
          const stepNewParts = payload.parts.filter(p => !state.stepPartsBefore.has(normalize(p)));
          const preferred = pickBestPartForCurrentCaption(addedParts.length > 0 ? addedParts : stepNewParts);
          if (preferred && (!state.activePart || addedParts.length > 0)) {
            pointAtPart(preferred, { select: false });
          }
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

diveBtn.addEventListener('click', () => {
  const part = state.selectedPart || state.activePart;
  if (!part) return;
  buildTopic(`What's inside the ${part}?`, `Learner clicked "${part}" on the current 3D model and wants to dive inside one scale down.`);
});

// Phase 3 connects Gemini Live voice here.
function startHoldPreview() {
  talkBtn.classList.add('is-listening');
  talkLabel.textContent = 'Listening…';
  setStatus('Listening…', 'listening');
}

function stopHoldPreview() {
  if (!talkBtn.classList.contains('is-listening')) return;
  talkBtn.classList.remove('is-listening');
  talkLabel.textContent = 'Hold to talk';
  setStatus('Ready', 'ready');
  showNotice('Gemini Live voice connects in Phase 3. Type any question below to watch Flash build it step by step.');
}

talkBtn.addEventListener('pointerdown', startHoldPreview);
talkBtn.addEventListener('pointerup', stopHoldPreview);
talkBtn.addEventListener('pointerleave', stopHoldPreview);

window.addEventListener('keydown', event => {
  if (event.code === 'Space' && document.activeElement !== questionInput) {
    event.preventDefault();
    startHoldPreview();
  }
});

window.addEventListener('keyup', event => {
  if (event.code === 'Space' && document.activeElement !== questionInput) {
    event.preventDefault();
    stopHoldPreview();
  }
});

askForm.addEventListener('submit', event => {
  event.preventDefault();
  const q = questionInput.value.trim();
  if (!q) {
    if (state.isBuilding) cancelBuild();
    return;
  }
  buildTopic(q);
});

questionInput.addEventListener('input', updateSendButton);

window.addEventListener('resize', () => {
  drawPointer();
});

renderCaption();
