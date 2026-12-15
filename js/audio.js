// Audio output. The machine writes samples into a ring buffer; a
// ScriptProcessorNode drains it, so emulation speed and audio stay decoupled.

// The card pulls its samples in blocks of 1,024 — about 21 ms apart — and the
// machine hands them over a frame at a time, so a queue left empty is a pull it
// cannot fill, which is heard as a crack in the sound. The queue is given this
// cushion of silence when the graph starts, and again whenever it is emptied, so
// a pull always finds every sample it asks for, however late the last frame was.
const CUSHION_MS = 80;

export class AudioOutput {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.gain = null;
    // Whether the card has been asked to come back and has not said yet, which
    // keeps a tap from asking it again while the phone has the sound.
    this.resuming = false;
    this.ring = new Float32Array(48000 * 4);
    this.writePos = 0;
    this.readPos = 0;
    this.volume = 0.8;
    this.muted = false;
    // How much silence the queue is kept ahead by, which the report shows.
    this.cushionMs = CUSHION_MS;
    // Filters: a DC blocker and a gentle top-end roll-off, as a real
    // Spectrum's beeper sounds through a small speaker.
    this.dcX = 0;
    this.dcY = 0;
    this.lp = 0;
    // What the debug report reads: how often the graph pulled samples, how many
    // it had to leave empty, how many were dropped to catch up, whether the
    // queue ran out, and the longest gap between two pulls — which is how long
    // the page was held up, and a gap longer than the queue is heard as one.
    this.stats = {
      pumps: 0,
      missing: 0,
      dropped: 0,
      gapMax: 0,
      lastPump: 0,
      low: Infinity,
      high: 0
    };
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
      // iOS plays a page's sound as ambient sound unless it asks for playback,
      // and ambient sound is what the phone's silent switch leaves alone: the
      // graph is made as playback sound, so a phone on silent is not a game
      // that has stopped writing the beeper.
      const session = navigator.audioSession;
      if (session && session.type !== 'playback') {
        try { session.type = 'playback'; } catch (e) { /* the browser keeps its own session */ }
      }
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
      this.prime();
    }
    // iOS gives an interrupted audio session a state of its own — a call, another
    // app's sound, the page taken away — and a graph left in it plays nothing and
    // is never pulled from, however long the game runs. It is not suspended, so
    // it was never asked to come back: every state that is not running is resumed
    // here. What the machine wrote while the card was away is dropped, since the
    // sound would otherwise come back seconds behind the picture.
    if (this.ctx.state !== 'running' && !this.resuming) {
      // A card that is interrupted keeps its resume pending until the phone gives
      // the sound back, and a finger on the stick asks for it again every time: one
      // wait is kept, and the promise that ends it is the one that starts the
      // sound, so what was queued meanwhile is dropped then.
      this.resuming = true;
      try { await this.ctx.resume(); } catch (e) { /* ignore */ }
      this.resuming = false;
      if (this.ctx.state === 'running') this.flush();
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

  // The number of samples the queue is kept ahead by, which the machine's own
  // clock is nudged to hold.
  cushionSamples() {
    return Math.round(this.sampleRate * this.cushionMs / 1000);
  }

  // Keep the queue a cushion of silence ahead of the card: a pull that finds the
  // queue empty is a crack in the sound, and the machine fills it a frame at a
  // time, which is more than one pull's worth and less than two.
  prime() {
    const ring = this.ring;
    if (!ring || !ring.length) return;
    const cushion = this.cushionSamples();
    const add = Math.min(cushion - this.buffered(), ring.length - 1);
    for (let i = 0; i < add; i++) {
      ring[this.writePos] = 0;
      this.writePos = (this.writePos + 1) % ring.length;
    }
  }

  // Drop the oldest samples while more than `max` are queued: sound that is
  // seconds behind the picture is worse than a sample dropped here and there.
  trim(max) {
    const len = this.ring.length;
    const avail = this.buffered();
    if (avail <= max) return;
    const drop = Math.ceil(avail - max);
    this.readPos = (this.readPos + drop) % len;
    this.stats.dropped += drop;
  }

  // What was queued is dropped, and the cushion is put back: what the machine
  // makes from now on is what is heard, a cushion of silence ahead of it.
  flush() {
    this.readPos = this.writePos;
    this.dcX = 0; this.dcY = 0; this.lp = 0;
    this.prime();
  }

  pump(out) {
    const stats = this.stats;
    const now = performance.now();
    if (stats.lastPump) {
      const gap = now - stats.lastPump;
      if (gap > stats.gapMax) stats.gapMax = gap;
    }
    stats.lastPump = now;
    stats.pumps++;
    const ring = this.ring;
    const len = ring.length;
    let avail = this.buffered();
    if (avail < stats.low) stats.low = avail;
    if (avail > stats.high) stats.high = avail;
    const last = avail > 0 ? ring[(this.writePos - 1 + len) % len] : 0;
    for (let i = 0; i < out.length; i++) {
      if (avail > 0) {
        out[i] = ring[this.readPos];
        this.readPos = (this.readPos + 1) % len;
        avail--;
      } else {
        out[i] = last * 0.9; // underrun: fade out rather than click
        stats.missing++;
      }
    }
  }
}
