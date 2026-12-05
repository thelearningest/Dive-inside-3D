// Dive inside — Browser audio engine for Gemini Live.
//
// 1. LiveAudioPlayer: schedules 24 kHz mono PCM16 audio chunks back to back on
//    Web Audio and flushes instantly on barge-in / interruption.
// 2. MicCapture: captures 16 kHz mono PCM16 audio via /pcm-worklet.js and keeps
//    the mic stream warm across Hold-to-Talk turns for zero press latency.

const OUTPUT_RATE = 24000;
const PLAYBACK_LEAD_SEC = 0.04;

function base64ToFloat32Pcm16(base64) {
  const binary = atob(base64);
  const len = binary.length;
  const bytes = new Uint8Array(len);
  for (let i = 0; i < len; i++) bytes[i] = binary.charCodeAt(i);
  const view = new DataView(bytes.buffer);
  const count = Math.floor(len / 2);
  const out = new Float32Array(count);
  for (let i = 0; i < count; i++) {
    out[i] = view.getInt16(i * 2, true) / 32768;
  }
  return out;
}

function arrayBufferToBase64(buffer) {
  const bytes = new Uint8Array(buffer);
  let binary = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    binary += String.fromCharCode(...bytes.subarray(i, i + chunk));
  }
  return btoa(binary);
}

function createAudioContext(sampleRate) {
  const Ctor = window.AudioContext || window.webkitAudioContext;
  if (!Ctor) throw new Error('Web Audio API is not available in this browser.');
  try {
    return sampleRate ? new Ctor({ sampleRate }) : new Ctor();
  } catch {
    return new Ctor();
  }
}

export class LiveAudioPlayer {
  constructor({ onFirstChunk, onIdle } = {}) {
    this.onFirstChunk = onFirstChunk || null;
    this.onIdle = onIdle || null;
    this.ctx = null;
    this.sources = new Set();
    this.generation = 0;
    this.turnHasAudio = false;
    this.nextTime = 0;
  }

  unlock() {
    if (!this.ctx) this.ctx = createAudioContext(OUTPUT_RATE);
    if (this.ctx.state === 'suspended') {
      this.ctx.resume().catch(() => {});
    }
  }

  beginTurn() {
    this.turnHasAudio = false;
  }

  flush() {
    this.generation++;
    for (const source of this.sources) {
      try {
        source.stop();
      } catch {
        // Already ended.
      }
    }
    this.sources.clear();
    this.turnHasAudio = false;
    this.nextTime = 0;
  }

  push(base64, sampleRate = OUTPUT_RATE) {
    this.unlock();
    const ctx = this.ctx;
    if (!ctx) return;

    const samples = base64ToFloat32Pcm16(base64);
    if (!samples.length) return;

    const buffer = ctx.createBuffer(1, samples.length, sampleRate);
    buffer.copyToChannel(samples, 0);

    const source = ctx.createBufferSource();
    source.buffer = buffer;
    source.connect(ctx.destination);

    const earliest = ctx.currentTime + PLAYBACK_LEAD_SEC;
    const startAt = this.sources.size > 0 ? Math.max(earliest, this.nextTime) : earliest;
    source.start(startAt);
    this.nextTime = startAt + buffer.duration;
    this.sources.add(source);

    const gen = this.generation;
    source.onended = () => {
      this.sources.delete(source);
      if (gen === this.generation && this.sources.size === 0 && this.onIdle) {
        this.onIdle();
      }
    };

    if (!this.turnHasAudio) {
      this.turnHasAudio = true;
      if (this.onFirstChunk) this.onFirstChunk();
    }
  }

  isPlaying() {
    return this.sources.size > 0;
  }
}

export class MicCapture {
  constructor({ onChunk } = {}) {
    this.onChunk = onChunk || null;
    this.stream = null;
    this.ctx = null;
    this.source = null;
    this.node = null;
    this.capturing = false;
    this.ready = false;
    this.generation = 0;
    this.holdId = 0;
  }

  async prepare() {
    if (this.ready && this.stream) {
      if (this.ctx && this.ctx.state === 'suspended') {
        await this.ctx.resume();
      }
      return;
    }

    if (!navigator.mediaDevices || !navigator.mediaDevices.getUserMedia) {
      throw new Error('Microphone capture is not supported in this browser.');
    }

    const generation = this.generation;
    const stream = await navigator.mediaDevices.getUserMedia({
      audio: {
        channelCount: 1,
        echoCancellation: true,
        noiseSuppression: true,
        autoGainControl: true,
      },
    });
    if (generation !== this.generation) {
      for (const track of stream.getTracks()) track.stop();
      return;
    }
    this.stream = stream;
    for (const track of stream.getTracks()) track.enabled = false;

    this.ctx = createAudioContext();
    if (this.ctx.state === 'suspended') {
      await this.ctx.resume();
      if (generation !== this.generation) return;
    }
    this.source = this.ctx.createMediaStreamSource(this.stream);

    if (this.ctx.audioWorklet) {
      await this.ctx.audioWorklet.addModule('/pcm-worklet.js');
      if (generation !== this.generation) return;
      const worklet = new AudioWorkletNode(this.ctx, 'pcm16-capture');
      worklet.port.onmessage = event => {
        if (!this.capturing || event.data.holdId !== this.holdId || !this.onChunk) return;
        const base64 = arrayBufferToBase64(event.data.buffer);
        if (base64) this.onChunk(base64);
      };
      this.source.connect(worklet);
      // Connect through a zero-gain node so the worklet stays active without mic loopback.
      const silence = this.ctx.createGain();
      silence.gain.value = 0;
      worklet.connect(silence);
      silence.connect(this.ctx.destination);
      this.node = worklet;
    } else {
      // Fallback for older WebViews lacking AudioWorklet.
      const processor = this.ctx.createScriptProcessor(2048, 1, 1);
      const ratio = this.ctx.sampleRate / 16000;
      processor.onaudioprocess = event => {
        if (generation !== this.generation || !this.capturing || !this.onChunk) return;
        const input = event.inputBuffer.getChannelData(0);
        const outLen = Math.floor(input.length / ratio);
        const pcm = new Int16Array(outLen);
        for (let i = 0; i < outLen; i++) {
          const s = input[Math.min(input.length - 1, Math.floor(i * ratio))];
          const clamped = s < -1 ? -1 : s > 1 ? 1 : s;
          pcm[i] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);
        }
        this.onChunk(arrayBufferToBase64(pcm.buffer));
      };
      this.source.connect(processor);
      const silence = this.ctx.createGain();
      silence.gain.value = 0;
      processor.connect(silence);
      silence.connect(this.ctx.destination);
      this.node = processor;
    }

    this.ready = true;
  }

  start() {
    this.holdId++;
    this.node?.port?.postMessage(this.holdId);
    for (const track of this.stream.getTracks()) track.enabled = true;
    this.capturing = true;
  }

  stop() {
    this.capturing = false;
    this.node?.port?.postMessage(null);
    for (const track of this.stream?.getTracks() || []) track.enabled = false;
  }

  destroy() {
    this.generation++;
    this.capturing = false;
    this.ready = false;
    if (this.node) {
      try {
        this.node.disconnect();
      } catch {
        // Ignore.
      }
      this.node = null;
    }
    if (this.source) {
      try {
        this.source.disconnect();
      } catch {
        // Ignore.
      }
      this.source = null;
    }
    if (this.stream) {
      for (const track of this.stream.getTracks()) track.stop();
      this.stream = null;
    }
    if (this.ctx) {
      this.ctx.close().catch(() => {});
      this.ctx = null;
    }
  }
}
