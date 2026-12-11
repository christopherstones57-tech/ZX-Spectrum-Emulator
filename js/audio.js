// Audio output. The machine writes samples into a ring buffer; a
// ScriptProcessorNode drains it, so emulation speed and audio stay decoupled.

export class AudioOutput {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.gain = null;
    this.ring = new Float32Array(48000 * 4);
    this.writePos = 0;
    this.readPos = 0;
    this.volume = 0.8;
    this.muted = false;
    // Filters: a DC blocker and a gentle top-end roll-off, as a real
    // Spectrum's beeper sounds through a small speaker.
    this.dcX = 0;
    this.dcY = 0;
    this.lp = 0;
  }

  get sampleRate() {
    return this.ctx ? this.ctx.sampleRate : 48000;
  }

  get running() {
    return !!this.ctx && this.ctx.state === 'running';
  }

  async start() {
    if (!this.ctx) {
      const Ctx = window.AudioContext || window.webkitAudioContext;
      if (!Ctx) return false;
      this.ctx = new Ctx({ latencyHint: 'interactive' });
      const size = 1024;
      this.node = this.ctx.createScriptProcessor
        ? this.ctx.createScriptProcessor(size, 1, 1)
        : null;
      this.gain = this.ctx.createGain();
      this.gain.gain.value = this.muted ? 0 : this.volume;
      if (this.node) {
        this.node.onaudioprocess = (e) => this.pump(e.outputBuffer.getChannelData(0));
        // A silent source keeps the processor pulling in every browser.
        const buffer = this.ctx.createBuffer(1, size, this.ctx.sampleRate);
        this.silence = this.ctx.createBufferSource();
        this.silence.buffer = buffer;
        this.silence.loop = true;
        this.silence.connect(this.node);
        this.silence.start();
        this.node.connect(this.gain);
        this.gain.connect(this.ctx.destination);
      }
      this.ring = new Float32Array(Math.max(48000, this.ctx.sampleRate) * 2);
      this.writePos = 0;
      this.readPos = 0;
    }
    if (this.ctx.state === 'suspended') {
      try { await this.ctx.resume(); } catch (e) { /* ignore */ }
    }
    return true;
  }

  setVolume(v) {
    this.volume = v;
    if (this.gain) this.gain.gain.value = this.muted ? 0 : v;
  }

  setMuted(m) {
    this.muted = m;
    if (this.gain) this.gain.gain.value = m ? 0 : this.volume;
  }

  // Called once per generated sample by the machine.
  write(sample) {
    const ring = this.ring;
    // DC blocker
    const x = sample;
    const y = x - this.dcX + 0.995 * this.dcY;
    this.dcX = x;
    this.dcY = y;
    // Low pass at about 9 kHz
    this.lp += (y - this.lp) * 0.7;
    ring[this.writePos] = this.lp;
    this.writePos = (this.writePos + 1) % ring.length;
    if (this.writePos === this.readPos) {
      // Overrun: drop the oldest sample.
      this.readPos = (this.readPos + 1) % ring.length;
    }
  }

  buffered() {
    const len = this.ring.length;
    return (this.writePos - this.readPos + len) % len;
  }

  // Drop the oldest samples while more than `max` are queued: sound that is
  // seconds behind the picture is worse than a sample dropped here and there.
  trim(max) {
    const len = this.ring.length;
    const avail = this.buffered();
    if (avail <= max) return;
    this.readPos = (this.readPos + Math.ceil(avail - max)) % len;
  }

  flush() {
    this.readPos = this.writePos;
    this.dcX = 0; this.dcY = 0; this.lp = 0;
  }

  pump(out) {
    const ring = this.ring;
    const len = ring.length;
    let avail = this.buffered();
    const last = avail > 0 ? ring[(this.writePos - 1 + len) % len] : 0;
    for (let i = 0; i < out.length; i++) {
      if (avail > 0) {
        out[i] = ring[this.readPos];
        this.readPos = (this.readPos + 1) % len;
        avail--;
      } else {
        out[i] = last * 0.9; // underrun: fade out rather than click
      }
    }
  }
}
