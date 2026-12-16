// Audio output. The machine writes samples into a ring buffer; a
// ScriptProcessorNode drains it, so emulation speed and audio stay decoupled.

// The card pulls its samples in blocks of 1,024 — about 21 ms apart — and the
// machine hands them over a frame at a time, so a queue left empty is a pull it
// cannot fill, which is heard as a crack in the sound. The queue is given this
// cushion of silence when the graph starts, and again whenever it is emptied, so
// a pull always finds every sample it asks for, however late the last frame was.
// A late animation frame is a debt the loop in main.js pays back over the turns
// after it, up to twelve frames — 240 ms at the machine's own fifty — and the
// machine writes nothing while it waits: twelve pulls of 1,024 samples fall
// inside that debt, which is 256 ms of the card's own samples, so the cushion
// is the debt and a pull more. A cushion of 80 ms was drained by a frame that
// came 82 ms late, and the report read the queue low at 9 ms and two pulls 714
// samples short; 280 ms leaves a pull of room beside the debt the loop keeps,
// so the cushion is put back at a pull that found it empty only once the page
// was held up or the card taken away, which is no crack at all.
const CUSHION_MS = 280;

// How long one resume is waited on before another is asked for: iOS keeps the
// promise pending until the phone gives the page its sound back, so a wait that
// never settles is one the card must not be left to wait on for good.
const RESUME_WAIT_MS = 500;

// How loud the machine is heard at the card at full volume: the beeper is a
// square wave at full scale and an AY's three channels add to it, so the whole
// of it is brought down to where a phone's speaker is not driven over its own
// limit, and the volume slider is left to the player above that. A tune at the
// game's own gain is heard through its own low pass below, which is what makes
// it heard as the notes it is written as, and not as a scream over the game.
const OUTPUT_LEVEL = 0.25;

// The top of the notes the games play, in hertz: a square wave is every odd
// harmonic of a note at once, and a phone's speaker with nothing between it
// and the card makes those harmonics a buzz. A two-pole low pass at the top of
// the notes keeps the note and rolls the harmonics above it off, as the game's
// own player does (js/audio.js of Speccy Forge): one pole passes the third
// harmonic of the top note only a little lower, so two are kept, twelve
// decibels an octave above it.
const TONE_TOP = 2600;

/** One pole's cut-off at the card's rate, for the low pass of TONE_TOP. */
function toneCut(rate) {
  return 1 - Math.exp(-2 * Math.PI * TONE_TOP / rate);
}

/**
 * A tenth of a second of silence, as a WAV: its samples are made here, so no
 * file lies beside the page and nothing of it is heard.
 */
function silenceWav() {
  const rate = 8000;
  const frames = rate / 10;
  const wav = new ArrayBuffer(44 + frames);
  const view = new DataView(wav);
  const tag = (at, text) => {
    for (let i = 0; i < text.length; i++) view.setUint8(at + i, text.charCodeAt(i));
  };
  tag(0, 'RIFF');
  view.setUint32(4, 36 + frames, true);
  tag(8, 'WAVE');
  tag(12, 'fmt ');
  view.setUint32(16, 16, true);          // the size of the format below
  view.setUint16(20, 1, true);           // uncompressed samples
  view.setUint16(22, 1, true);           // one channel
  view.setUint32(24, rate, true);
  view.setUint32(28, rate, true);        // a byte a sample, so a byte a frame
  view.setUint16(32, 1, true);           // the bytes in a frame
  view.setUint16(34, 8, true);           // eight bits a sample
  tag(36, 'data');
  view.setUint32(40, frames, true);
  // Eight-bit samples are unsigned, and 128 is the silence in the middle.
  new Uint8Array(wav, 44).fill(128);
  return URL.createObjectURL(new Blob([wav], { type: 'audio/wav' }));
}

/**
 * Hold the page's sound as playback sound: a silent audio element of the page's
 * own is played and left playing. An audio element is playback sound by itself,
 * so the session stays playback — the one sound the phone's silent switch
 * leaves alone — even in a browser with no session to ask, where the graph
 * would otherwise be ambient sound and the game would have no sound at all
 * while the phone's switch is on. It is asked for from inside a tap, which is
 * where the card is started, and asked again whenever it is found stopped,
 * which iOS does with it when the page is left away.
 */
let keepEl = null;
function keepTheSession() {
  if (keepEl) {
    if (keepEl.paused || keepEl.ended) {
      const playing = keepEl.play();
      if (playing && playing.catch) playing.catch(() => { /* the next tap asks again */ });
    }
    return keepEl;
  }
  try {
    const el = document.createElement('audio');
    el.src = silenceWav();
    el.loop = true;
    el.preload = 'auto';
    el.setAttribute('playsinline', '');
    el.setAttribute('aria-hidden', 'true');
    // It is silence seen by no one, so it is kept out of the page's way.
    el.style.cssText = 'position:fixed;left:-4px;bottom:0;width:1px;height:1px;opacity:0;pointer-events:none';
    document.body.append(el);
    keepEl = el;
    const playing = el.play();
    if (playing && playing.catch) playing.catch(() => { /* the next tap asks again */ });
  } catch (err) {
    keepEl = null;
  }
  return keepEl;
}

export class AudioOutput {
  constructor() {
    this.ctx = null;
    this.node = null;
    this.gain = null;
    // Whether the card has been asked to come back and has not said yet, which
    // keeps a tap from asking it again while the phone has the sound.
    this.resuming = false;
    this.resumedAt = 0;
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
    this.lp2 = 0;
    this.cut = toneCut(48000);
    // What the debug report reads: how often the graph pulled samples, how many
    // it had to leave empty, how many were dropped to catch up, whether the
    // queue ran out, and the longest gap between two pulls — which is how long
    // the page was held up, and a gap longer than the queue is heard as one.
    // The counts beside them say where a crack in the sound came from: a pull
    // that ran the queue out, the cushion put back — the ones put back at such a
    // pull and the rest counted apart, since a cushion put back as the sound
    // starts again or after a tape load raced is no crack at all — the trim that
    // dropped what the queue was too full to hold, and the spells the card
    // spent away.
    this.stats = {
      pumps: 0,
      missing: 0,
      dropped: 0,
      gapMax: 0,
      lastPump: 0,
      low: Infinity,
      high: 0,
      shorts: 0,
      primes: 0,
      reprimes: 0,
      trims: 0,
      awaySpells: 0,
      awayMs: 0
    };
    // Whether the card was not running at the last turn of the machine, so a
    // spell away is counted once rather than at every turn of it.
    this.away = false;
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
      // The low pass is worked out for the rate the card really runs at: a cut
      // worked out for 48 kHz is not the one a card at 44.1 kHz keeps.
      this.cut = toneCut(this.ctx.sampleRate);
      // A browser with no session to ask plays the page as ambient sound, which
      // the phone's silent switch mutes: the page's own silent element is played
      // instead, since an element is playback sound in every browser.
      keepTheSession();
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
    if (this.ctx.state !== 'running') {
      // A card that is interrupted keeps its resume pending until the phone gives
      // the sound back, and a finger on the stick asks for it again every time:
      // one wait is kept, and the promise that ends it is the one that starts the
      // sound, so what was queued meanwhile is dropped then. A wait that never
      // settles is asked again after a moment, though: one kept for good would
      // leave the card asleep for good, which is a game with no sound at all.
      const waiting = this.resuming && performance.now() - this.resumedAt < RESUME_WAIT_MS;
      if (!waiting) {
        this.resuming = true;
        this.resumedAt = performance.now();
        // The page's silent element is what holds the session as playback sound,
        // and iOS stops it with the page: it is asked for again from this tap,
        // which is the only way a page's sound is given back.
        keepTheSession();
        try { await this.ctx.resume(); } catch (e) { /* ignore */ }
        this.resuming = false;
        if (this.ctx.state === 'running') this.flush();
      }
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
    // Two poles at TONE_TOP: a square wave is every odd harmonic of the note
    // at once, so the harmonics above the notes are rolled off and the note is
    // heard as a note rather than as a buzz over the game.
    const cut = this.cut;
    this.lp += (y - this.lp) * cut;
    this.lp2 += (this.lp - this.lp2) * cut;
    ring[this.writePos] = this.lp2 * OUTPUT_LEVEL;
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
    if (add <= 0) return;
    this.stats.primes++;
    for (let i = 0; i < add; i++) {
      ring[this.writePos] = 0;
      this.writePos = (this.writePos + 1) % ring.length;
    }
  }

  // A second of play the card was not running in: iOS takes the sound away for
  // a call, another app's sound or the page put away, and the machine goes on
  // making samples that nothing is heard through. The spell is counted once,
  // and so is the time it lasts. What was written while it was away is dropped
  // when it is given back: left in the queue, the sound comes back that much
  // behind the picture — a spell of the card away for 0.4 s left the trim to
  // drop a block of it and play the rest 350 ms late — and the cushion is put
  // back, so what is made from the return on is what is heard.
  notePlay(running, ms) {
    if (running) {
      // A card given back without the resume asked for in start() resolves
      // here first: the queue is emptied and its cushion put back before the
      // trim could drop what was made while nothing was heard.
      if (this.away) this.flush();
      this.away = false;
      return;
    }
    if (!this.away) {
      this.away = true;
      this.stats.awaySpells++;
    }
    if (ms > 0) this.stats.awayMs += ms;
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
    this.stats.trims++;
  }

  // What was queued is dropped, and the cushion is put back: what the machine
  // makes from now on is what is heard, a cushion of silence ahead of it.
  flush() {
    this.readPos = this.writePos;
    this.dcX = 0; this.dcY = 0; this.lp = 0; this.lp2 = 0;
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
    let short = false;
    for (let i = 0; i < out.length; i++) {
      if (avail > 0) {
        out[i] = ring[this.readPos];
        this.readPos = (this.readPos + 1) % len;
        avail--;
      } else {
        out[i] = last * 0.9; // underrun: fade out rather than click
        stats.missing++;
        short = true;
      }
    }
    // A pull that ran the queue out is a crack in the sound, and the machine
    // fills it a frame at a time, which is less than the pull after it asks
    // for: the cushion is put back here, as it is when the graph starts, so
    // the pull after this one finds every sample it asks for. Left empty, the
    // queue cracks again at every pull from here on, until the machine has
    // made a frame more than a pull takes.
    if (short) {
      stats.shorts++;
      // The cushion is put back here because a pull found it short, which is
      // the crack; one put back as the sound starts again or after a race is
      // no crack, and the report counts the two apart.
      stats.reprimes++;
      this.prime();
    }
  }
}
