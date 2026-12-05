// Dive inside — Studio Canvas host controller (Phase 1).
//
// Connects to the isolated card frame (/card.html) via same-origin postMessage,
// feeds one sample circulation() statement on startup, handles 3D part clicks,
// and links spoken/displayed caption text directly to the active 3D part with
// a live curved pointer line.

const frame = document.getElementById('stage-frame');
const pointerOverlay = document.getElementById('pointer-overlay');
const pointerShadow = document.getElementById('pointer-shadow');
const pointerLine = document.getElementById('pointer-line');
const pointerOrigin = document.getElementById('pointer-origin');
const pointerRing = document.getElementById('pointer-ring');
const pointerTarget = document.getElementById('pointer-target');

const statusDot = document.getElementById('status-dot');
const statusText = document.getElementById('status-text');
const partChip = document.getElementById('part-chip');
const partChipName = document.getElementById('part-chip-name');
const partChipHint = document.getElementById('part-chip-hint');
const partChipClose = document.getElementById('part-chip-close');
const diveBtn = document.getElementById('dive-btn');

const captionTextEl = document.getElementById('caption-text');
const walkthroughBtn = document.getElementById('walkthrough-btn');
const walkthroughLabel = document.getElementById('walkthrough-label');
const inlineError = document.getElementById('inline-error');
const askForm = document.getElementById('ask-form');
const questionInput = document.getElementById('question-input');
const talkBtn = document.getElementById('talk-btn');
const talkLabel = document.getElementById('talk-label');

const SAMPLE_CAPTION =
  'Blood picks up oxygen in the lungs, returns through the pulmonary veins to the left atrium and left ventricle, and is pumped through the aorta to the body.';

const state = {
  stageReady: false,
  knownParts: [],
  captionText: SAMPLE_CAPTION,
  activePart: null,
  selectedPart: null,
  anchor: null,
  walkthroughTimer: null,
  walkthroughIndex: -1,
};

function normalize(value) {
  return String(value || '')
    .trim()
    .toLowerCase()
    .replace(/\s+/g, ' ');
}

function escapeRegExp(str) {
  return str.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
}

function setStatus(label, mode = 'ready') {
  statusText.textContent = label;
  statusDot.className = 'status-dot';
  if (mode === 'building') statusDot.classList.add('is-building');
  else if (mode === 'listening') statusDot.classList.add('is-listening');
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

function feedSampleCirculation() {
  const { w, h, x, y, fw, fh } = computeStageGeometry();
  setStatus('Building model…', 'building');
  sendToStage({ type: 'beginStream', w, h, pace: 'estimate' });
  const statement = `circulation(${x}, ${y}, ${fw}, ${fh}, { beat: 62, lap: 11 });`;
  sendToStage({ type: 'feed', code: statement, done: true });
}

function renderCaption() {
  const text = state.captionText;
  captionTextEl.innerHTML = '';

  const parts = [...state.knownParts].sort((a, b) => b.length - a.length);
  if (parts.length === 0) {
    captionTextEl.textContent = text;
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
    startX = Math.max(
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

// Public hook so Phase 3/4 Live captions can update text & automatically point at the latest mentioned part.
window.DiveInsideUI = {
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
      feedSampleCirculation();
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
    if (msg.type === 'done' || msg.type === 'settled') {
      setStatus('Ready', 'ready');
      sendToHost({ type: 'requestParts' });
      return;
    }
    if (msg.type === 'error' && msg.message) {
      setStatus('Stage error', 'ready');
      showNotice(msg.message);
    }
    return;
  }

  if (payload.from === 'host') {
    if (payload.type === 'partsList' && Array.isArray(payload.parts)) {
      const hadParts = state.knownParts.length > 0;
      state.knownParts = payload.parts;
      renderCaption();
      if (payload.parts.length > 0) {
        setStatus('Ready', 'ready');
        if (!hadParts && !state.activePart) {
          // Highlight the first mentioned part so the pointer behavior is visible right away.
          const mentioned = getMentionedPartsInOrder();
          if (mentioned.length > 0) {
            pointAtPart(mentioned[0], { select: false });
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

walkthroughBtn.addEventListener('click', () => {
  if (state.walkthroughTimer != null) stopWalkthrough();
  else startWalkthrough();
});

partChipClose.addEventListener('click', clearSelection);

diveBtn.addEventListener('click', () => {
  const part = state.selectedPart || state.activePart || 'this part';
  showNotice(`"What's inside ${part}?" will build the next 3D level in Phase 4.`);
});

// Phase 1 preview feedback for voice and typed backup (wired to Flash & Live in Phases 2–3).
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
  showNotice('Gemini Live voice connects in Phase 3. For Phase 1, rotate the 3D model, click any part, or hover words in the caption.');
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
  if (!q) return;
  showNotice('Flash 3D builder connects in Phase 2 — keeping your draft ready.');
});

window.addEventListener('resize', () => {
  drawPointer();
});

renderCaption();
