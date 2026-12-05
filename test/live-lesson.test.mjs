import test from 'node:test';
import assert from 'node:assert/strict';
import { setImmediate as tick } from 'node:timers/promises';
import { readFileSync } from 'node:fs';
import { runInNewContext } from 'node:vm';

class Element extends EventTarget {
  classList = { add() {}, remove() {}, toggle() {} };
  setAttribute() {}
  appendChild() {}
  querySelectorAll() { return []; }
  getBoundingClientRect() { return { width: 900, height: 700 }; }
  emit(type, props = {}) { this.dispatchEvent(Object.assign(new Event(type), props)); }
}

// Only browser APIs are faked. Import a fresh page and use its real event
// handlers, MicCapture and LiveAudioPlayer for each scenario.
let pageId = 0;
async function page(t, permission) {
  const window = new Element();
  const document = new Element();
  const elements = new Map();
  document.getElementById = id => {
    if (!elements.has(id)) elements.set(id, new Element());
    return elements.get(id);
  };
  document.createElement = () => new Element();
  const stage = [];
  const source = { postMessage: m => { if (m.to === 'stage') stage.push(m.message); } };
  document.getElementById('stage-frame').contentWindow = source;
  window.location = { origin: 'http://localhost', protocol: 'http:', host: 'localhost' };
  window.setTimeout = () => 1;
  window.clearTimeout = () => {};

  const sent = [];
  let ws;
  class Socket extends Element {
    static OPEN = 1;
    readyState = 1;
    constructor() { super(); ws = this; queueMicrotask(() => this.receive('ready')); }
    send(data) { sent.push(JSON.parse(data)); }
    receive(type, props) { this.emit('message', { data: JSON.stringify({ type, ...props }) }); }
    close() { this.readyState = 3; queueMicrotask(() => this.emit('close')); }
  }
  const track = { enabled: true, stopped: false, stop() { this.stopped = true; } };
  const stream = { getTracks: () => [track] };
  const navigator = { mediaDevices: { getUserMedia: async () => { await permission; return stream; } } };
  const sources = [];
  const node = () => ({ connect() {}, disconnect() {} });
  let port;
  class Worklet {
    constructor() {
      port = { postMessage(id) { this.id = id; } };
      Object.assign(this, node(), { port });
    }
  }
  window.AudioContext = class {
    currentTime = 0;
    audioWorklet = { async addModule() {} };
    createMediaStreamSource() { return node(); }
    createGain() { return { ...node(), gain: {} }; }
    createBuffer() { return { duration: 1, copyToChannel() {} }; }
    createBufferSource() {
      const source = { ...node(), start() {}, stop() { this.stopped = true; } };
      sources.push(source);
      return source;
    }
    async close() {}
  };
  for (const [key, value] of Object.entries({ window, document, navigator, WebSocket: Socket, AudioWorkletNode: Worklet })) {
    const previous = Object.getOwnPropertyDescriptor(globalThis, key);
    Object.defineProperty(globalThis, key, { value, configurable: true });
    t.after(() => {
      if (previous) Object.defineProperty(globalThis, key, previous);
      else delete globalThis[key];
    });
  }
  await import('../public/app.js?page=' + ++pageId);
  const press = async () => { window.emit('keydown', { code: 'Space' }); await tick(); };
  const release = () => window.emit('keyup', { code: 'Space' });
  await press();
  return {
    window, document, track, sent, stage, ws, press, release,
    get port() { return port; },
    chunk(holdId = port.id) { port.onmessage({ data: { holdId, buffer: new ArrayBuffer(2) } }); },
    line(k) {
      window.emit('message', { source, origin: window.location.origin,
        data: { from: 'stage', message: { type: 'lineDue', k, text: 'Line ' + k } } });
    },
    tap(part) {
      window.emit('message', { source, origin: window.location.origin,
        data: { from: 'stage', message: { type: 'figurePart', text: part } } });
    },
    taps() { return sent.filter(m => m.type === 'partClick').map(m => m.part); },
    audio() { ws.receive('audio', { data: 'AAA=' }); return sources.at(-1); },
    idle() { ws.receive('turnComplete', { isIdle: true }); },
    prompts() { return sent.filter(m => m.type === 'text').map(m => m.text); },
    ends() { return stage.filter(m => m.type === 'lineEnded').map(m => m.k); },
    lesson() {
      release();
      ws.receive('buildStart', { buildId: 1, topic: 'Demo' });
      ws.receive('buildChunk', { buildId: 1, text: "step(1);\nsay('First');\nstep(2);\nsay('Second');" });
      ws.receive('buildDone', { buildId: 1 });
      this.idle();
      this.line(0);
    },
  };
}

for (const event of ['keyup in input', 'blur', 'hidden']) {
  test(event + ' stops audio and ends the hold once', async t => {
    const p = await page(t);
    const id = p.port.id;
    p.chunk();
    if (event === 'blur') p.window.emit('blur');
    if (event === 'hidden') {
      p.document.hidden = true;
      p.document.emit('visibilitychange');
    }
    p.document.activeElement = p.document.getElementById('question-input');
    if (event === 'keyup in input') p.release();
    assert.equal(p.track.enabled, false);
    p.release();
    p.chunk(id);
    assert.deepEqual(p.sent.map(m => m.type), ['activityStart', 'audio', 'activityEnd']);
  });
}

test('a new hold rejects late audio from the previous hold and disconnect stops the track', async t => {
  const p = await page(t);
  const oldId = p.port.id;
  p.release();
  await p.press();
  p.chunk(oldId);
  p.chunk();
  assert.equal(p.sent.filter(m => m.type === 'audio').length, 1);
  p.ws.close();
  await tick();
  assert.equal(p.track.stopped, true);
});

test('releasing before permission arrives stops the late track without starting a turn', async t => {
  let grant;
  const p = await page(t, new Promise(resolve => { grant = resolve; }));
  p.release();
  grant();
  await tick();
  assert.equal(p.track.stopped, true);
  assert.deepEqual(p.sent, []);
});

for (const late of [false, true]) {
  test('interruption ' + (late ? 'after' : 'before') + ' the next line request preserves it', async t => {
    const p = await page(t);
    p.lesson();
    const narration = p.audio();
    await p.press();
    assert.equal(narration.stopped, true);
    if (!late) { p.ws.receive('interrupted'); p.idle(); }
    p.line(1);
    assert.equal(p.prompts().length, 1);
    p.release();
    if (late) { p.ws.receive('interrupted'); p.idle(); }
    assert.equal(p.prompts().length, 1);
    const reply = p.audio();
    p.idle();
    assert.equal(p.prompts().length, 1);
    reply.onended();
    assert.equal(p.prompts().length, 2);
    assert.match(p.prompts()[1], /^Step 2/);
    p.audio().onended();
    p.idle();
    assert.deepEqual(p.ends(), [0, 1]);
  });
}

test('a tap mid-step never cuts the tutor off and is answered before the next step', async t => {
  const p = await page(t);
  p.lesson();
  const narration = p.audio();
  p.tap('aorta');
  assert.notEqual(narration.stopped, true);
  assert.deepEqual(p.taps(), []);
  p.idle();
  assert.deepEqual(p.taps(), []);
  narration.onended();
  assert.deepEqual(p.ends(), [0]);
  assert.deepEqual(p.taps(), ['aorta']);
  p.line(1);
  assert.equal(p.prompts().length, 1);
  const reply = p.audio();
  p.idle();
  reply.onended();
  assert.equal(p.prompts().length, 2);
  assert.match(p.prompts()[1], /^Step 2/);
});

test('a tap while the tutor is quiet is answered at once', async t => {
  const p = await page(t);
  p.lesson();
  const narration = p.audio();
  p.idle();
  narration.onended();
  p.tap('septum');
  assert.deepEqual(p.taps(), ['septum']);
});

test('speaking drops a tap that was waiting for the step', async t => {
  const p = await page(t);
  p.lesson();
  const narration = p.audio();
  p.tap('aorta');
  await p.press();
  assert.equal(narration.stopped, true);
  p.ws.receive('interrupted');
  p.idle();
  p.release();
  const reply = p.audio();
  p.idle();
  reply.onended();
  assert.deepEqual(p.taps(), []);
});

test('Pause lets buffered narration end and defers the next line until Play', async t => {
  const p = await page(t);
  p.lesson();
  const audio = p.audio();
  p.idle();
  p.window.DiveInsideUI.togglePause();
  audio.onended();
  assert.deepEqual(p.ends(), [0]);
  p.line(1);
  assert.equal(p.prompts().length, 1);
  p.window.DiveInsideUI.togglePause();
  assert.equal(p.prompts().length, 2);
});

test('disconnect while paused preserves the queued line for timed playback', async t => {
  const p = await page(t);
  p.lesson();
  await p.press();
  p.line(1);
  const ui = p.window.DiveInsideUI;
  ui.togglePause();
  p.ws.close();
  await tick();
  assert.equal(p.track.stopped, true);
  assert.equal(ui.getState().liveDriven, false);
  assert.equal(ui.getState().paused, true);
  ui.togglePause();
  assert.equal(ui.getState().currentStepIdx, 1);
  assert.ok(p.stage.some(m => m.type === 'lineStarted' && m.k === 1));
});

test('the worklet discards idle samples and partial chunks between holds', () => {
  const chunks = [];
  let processor;
  runInNewContext(readFileSync(new URL('../public/pcm-worklet.js', import.meta.url), 'utf8'), {
    sampleRate: 16000,
    AudioWorkletProcessor: class { port = { postMessage: m => chunks.push(m) }; },
    registerProcessor(name, Processor) { processor = new Processor(); },
  });
  const input = (size, value) => processor.process([[new Float32Array(size).fill(value)]]);
  input(1280, 1);
  processor.port.onmessage({ data: 1 });
  input(640, 1);
  processor.port.onmessage({ data: null });
  input(1280, 1);
  processor.port.onmessage({ data: 2 });
  input(1280, -1);
  assert.equal(chunks.length, 1);
  assert.equal(chunks[0].holdId, 2);
  assert.ok(new Int16Array(chunks[0].buffer).every(sample => sample === -32768));
});
