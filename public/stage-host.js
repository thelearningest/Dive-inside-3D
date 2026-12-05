// Same-origin bridge between the vendored OpenClicky stage (inside card.html)
// and the parent Studio Canvas app shell.
//
// 1. Exposes window.chrome.webview so stage.js and figure3d.js run unedited.
// 2. Defers the 'ready' event until both stage.js AND the figure3d.js ES module
//    (window.Figure3D) are loaded, avoiding any startup race condition.
// 3. Watches #labels3d to report available part names and tracks the live
//    screen coordinates of whichever part is currently pointed at by the
//    tutor's caption or a click.
'use strict';

(function () {
  const origin = window.location.origin;
  const stageListeners = [];

  let stageSentReady = false;
  let readyForwarded = false;
  let pointedName = null;
  let rafId = null;
  let lastCoordsKey = '';
  let lastPartsKey = '';

  function postToParent(payload) {
    if (window.parent && window.parent !== window) {
      window.parent.postMessage(payload, origin);
    }
  }

  function flushReadyIfPossible() {
    if (readyForwarded || !stageSentReady) return;
    if (window.Figure3D) {
      readyForwarded = true;
      postToParent({ from: 'stage', message: { type: 'ready' } });
      return;
    }
    setTimeout(flushReadyIfPossible, 25);
  }

  // The stage treats any press that moves under 5 px as a click, however long it
  // is held, so taking hold of a part to turn the model selected it and cut the
  // tutor off. Time each press here (capture phase runs before the stage's own
  // pointerup handler) and drop part clicks from presses held like a grab.
  const CLICK_MAX_MS = 400;
  let pressStartedAt = null;
  let lastPressMs = null;
  window.addEventListener('pointerdown', () => {
    pressStartedAt = performance.now();
    lastPressMs = null;
  }, true);
  window.addEventListener('pointerup', () => {
    if (pressStartedAt !== null) lastPressMs = performance.now() - pressStartedAt;
    pressStartedAt = null;
  }, true);
  window.addEventListener('pointercancel', () => {
    pressStartedAt = null;
    lastPressMs = null;
  }, true);

  window.chrome = window.chrome || {};
  window.chrome.webview = {
    postMessage(message) {
      if (message && message.type === 'ready') {
        stageSentReady = true;
        flushReadyIfPossible();
        return;
      }
      if (message && message.type === 'figurePart' && lastPressMs !== null && lastPressMs > CLICK_MAX_MS) {
        lastPressMs = null;
        return;
      }
      postToParent({ from: 'stage', message });
    },
    addEventListener(type, listener) {
      if (type === 'message' && typeof listener === 'function') {
        stageListeners.push(listener);
      }
    },
  };

  function normalizeName(text) {
    return String(text || '')
      .trim()
      .toLowerCase()
      .replace(/\s+/g, ' ');
  }

  function findLabelGroup(name) {
    const labelsSvg = document.getElementById('labels3d');
    if (!labelsSvg || !name) return null;
    const target = normalizeName(name);
    const targetSingular = target.replace(/s$/, '');
    const groups = Array.from(labelsSvg.querySelectorAll('g'));
    for (const group of groups) {
      const textEl = group.querySelector('text');
      if (!textEl) continue;
      const current = normalizeName(textEl.textContent);
      if (current === target || current.replace(/s$/, '') === targetSingular) {
        return group;
      }
    }
    return null;
  }

  function publishPartsList() {
    const labelsSvg = document.getElementById('labels3d');
    if (!labelsSvg) return;
    const parts = [];
    const seen = new Set();
    for (const textEl of labelsSvg.querySelectorAll('g text')) {
      const label = String(textEl.textContent || '').trim();
      const key = normalizeName(label);
      if (label && !seen.has(key)) {
        seen.add(key);
        parts.push(label);
      }
    }
    const key = parts.join('|');
    if (key !== lastPartsKey) {
      lastPartsKey = key;
      postToParent({ from: 'host', type: 'partsList', parts });
    }
  }

  function applyPointClass(group) {
    const labelsSvg = document.getElementById('labels3d');
    if (!labelsSvg) return;
    for (const g of labelsSvg.querySelectorAll('g.is-pointed')) {
      if (g !== group) g.classList.remove('is-pointed');
    }
    if (group) {
      group.classList.add('is-pointed');
      labelsSvg.classList.add('has-pointed');
    } else {
      labelsSvg.classList.remove('has-pointed');
    }
  }

  function trackPointedAnchor() {
    if (!pointedName) {
      rafId = null;
      return;
    }
    const group = findLabelGroup(pointedName);
    applyPointClass(group);

    if (group) {
      const dot = group.querySelector('circle');
      const targetEl = dot || group.querySelector('rect') || group;
      const rect = targetEl.getBoundingClientRect();
      const style = window.getComputedStyle(group);
      const visible =
        style.display !== 'none' &&
        style.visibility !== 'hidden' &&
        parseFloat(style.opacity || '1') > 0.05 &&
        rect.width >= 0 &&
        (rect.left !== 0 || rect.top !== 0 || rect.width > 0);

      const x = Math.round((rect.left + rect.width / 2) * 10) / 10;
      const y = Math.round((rect.top + rect.height / 2) * 10) / 10;
      const key = `${pointedName}:${x}:${y}:${visible ? 1 : 0}`;
      if (key !== lastCoordsKey) {
        lastCoordsKey = key;
        postToParent({
          from: 'host',
          type: 'partAnchor',
          name: pointedName,
          x,
          y,
          visible,
        });
      }
    } else if (lastCoordsKey !== `${pointedName}:none`) {
      lastCoordsKey = `${pointedName}:none`;
      postToParent({
        from: 'host',
        type: 'partAnchor',
        name: pointedName,
        visible: false,
      });
    }

    rafId = window.requestAnimationFrame(trackPointedAnchor);
  }

  function setPointedPart(name) {
    pointedName = name ? String(name).trim() : null;
    lastCoordsKey = '';
    if (!pointedName) {
      applyPointClass(null);
      if (rafId != null) {
        window.cancelAnimationFrame(rafId);
        rafId = null;
      }
      postToParent({ from: 'host', type: 'partAnchor', name: null, visible: false });
      return;
    }
    if (rafId == null) {
      rafId = window.requestAnimationFrame(trackPointedAnchor);
    }
  }

  window.addEventListener('message', event => {
    if (event.origin !== origin || event.source !== window.parent) return;
    const data = event.data;
    if (!data || typeof data !== 'object') return;

    if (data.to === 'stage') {
      for (const listener of stageListeners) {
        listener({ data: data.message });
      }
      return;
    }

    if (data.to === 'host') {
      if (data.type === 'pointPart') {
        setPointedPart(data.name || null);
      } else if (data.type === 'requestParts') {
        lastPartsKey = '';
        publishPartsList();
      }
    }
  });

  window.addEventListener('DOMContentLoaded', () => {
    const labelsSvg = document.getElementById('labels3d');
    if (labelsSvg) {
      const observer = new MutationObserver(() => {
        publishPartsList();
      });
      observer.observe(labelsSvg, { childList: true, subtree: true, characterData: true });
    }
    flushReadyIfPossible();
  });

  window.addEventListener('load', () => {
    flushReadyIfPossible();
    publishPartsList();
  });
})();
