// Dive inside — Self-hosted AudioWorkletProcessor for 16 kHz mono PCM16 mic capture.
// Loaded from /pcm-worklet.js to stay compliant with strict script-src 'self' CSP.

const TARGET_RATE = 16000;
const CHUNK_SAMPLES = 1280; // 80 ms at 16 kHz

class Pcm16CaptureProcessor extends AudioWorkletProcessor {
  constructor() {
    super();
    this.ratio = sampleRate / TARGET_RATE;
    this.phase = 0;
    this.out = new Int16Array(CHUNK_SAMPLES);
    this.outIdx = 0;
    this.holdId = null;
    this.port.onmessage = ({ data }) => {
      this.holdId = data;
      this.outIdx = 0;
      this.phase = 0;
    };
  }

  process(inputs) {
    if (this.holdId === null) return true;
    const input = inputs[0];
    if (!input || !input.length) return true;
    const channel = input[0];
    if (!channel || !channel.length) return true;

    let pos = this.phase;
    const len = channel.length;

    while (pos < len) {
      const idx = Math.floor(pos);
      const frac = pos - idx;
      const s0 = channel[idx];
      const s1 = idx + 1 < len ? channel[idx + 1] : s0;
      const sample = s0 + (s1 - s0) * frac;
      const clamped = sample < -1 ? -1 : sample > 1 ? 1 : sample;
      this.out[this.outIdx++] = clamped < 0 ? Math.round(clamped * 32768) : Math.round(clamped * 32767);

      if (this.outIdx >= CHUNK_SAMPLES) {
        const buffer = this.out.buffer;
        this.port.postMessage({ holdId: this.holdId, buffer }, [buffer]);
        this.out = new Int16Array(CHUNK_SAMPLES);
        this.outIdx = 0;
      }

      pos += this.ratio;
    }

    this.phase = pos - len;
    return true;
  }
}

registerProcessor('pcm16-capture', Pcm16CaptureProcessor);
