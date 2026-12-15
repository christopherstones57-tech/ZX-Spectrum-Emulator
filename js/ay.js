// AY-3-8912 programmable sound generator, as fitted to the 128 / +2.
// Three square-wave tone channels, one noise generator and one envelope
// generator, clocked at half the CPU clock (1.7734 MHz).

const CLOCK_DIV = 2; // AY clock = CPU clock / 2

export class AY {
  constructor() {
    this.regs = new Uint8Array(16);
    this.reset();
  }

  reset() {
    this.regs.fill(0);
    this.selected = 0;
    this.ch = [
      { count: 0, out: 0 },
      { count: 0, out: 0 },
      { count: 0, out: 0 }
    ];
    this.noiseCount = 0;
    this.noiseOut = 0;
    this.lfsr = 1;
    this.envCount = 0;
    this.envVol = 0;
    this.envDir = -1;
    this.envHold = false;
    this.envStarted = false;
    this.out = 0;
    // How often the chip has been written: the debug report says whether a tune
    // that went quiet stopped being written at all.
    this.writes = 0;
  }

  write(isData, v) {
    v &= 0xff;
    this.writes++;
    if (isData) {
      const r = this.selected;
      this.regs[r] = v;
      if (r === 13) {
        // A new envelope shape starts the envelope again.
        this.envCount = 0;
        this.envStarted = false;
        this.envHold = false;
        this.envVol = 0;
        this.envDir = -1;
      }
    } else {
      this.selected = v & 0x0f;
    }
  }

  read(isData) {
    return this.regs[this.selected];
  }

  // Advance by `ticks` AY clock cycles (fractional) and compute one output
  // sample in the range -1..1.
  step(ticks) {
    const r = this.regs;
    const mixer = r[7];

    // Tone counters.
    for (let c = 0; c < 3; c++) {
      const ch = this.ch[c];
      let period = (r[c * 2] | (r[c * 2 + 1] << 8)) & 0x0fff;
      if (period === 0) period = 1;
      ch.count -= ticks;
      let guard = 0;
      while (ch.count <= 0) {
        ch.count += period * 8;
        ch.out ^= 1;
        if (++guard > 512) break;
      }
    }

    // Noise generator: 17-bit LFSR stepped at the noise frequency.
    let nperiod = r[6] & 0x1f;
    if (nperiod === 0) nperiod = 1;
    this.noiseCount -= ticks;
    let guard = 0;
    while (this.noiseCount <= 0) {
      this.noiseCount += nperiod * 16;
      const bit = ((this.lfsr & 1) ^ ((this.lfsr >> 3) & 1)) & 1;
      this.lfsr = (this.lfsr >> 1) | (bit << 16);
      this.noiseOut = this.lfsr & 1;
      if (++guard > 512) break;
    }

    // Envelope generator: sixteen steps, each 16 * period AY clocks: the
    // envelope cycle is 256 * period clocks, as the chip's datasheet gives it,
    // and a period of nought is half the one of a period of 1.
    let eperiod = r[11] | (r[12] << 8);
    if (eperiod === 0) eperiod = 0.5;
    this.envCount -= ticks;
    guard = 0;
    while (this.envCount <= 0) {
      this.envCount += eperiod * 16;
      this.envTick();
      if (++guard > 64) break;
    }

    // Mix the three channels: tone and/or noise through the volume table.
    let sum = 0;
    for (let c = 0; c < 3; c++) {
      const ch = this.ch[c];
      const toneEnabled = (mixer & (1 << c)) === 0;
      const noiseEnabled = (mixer & (1 << (c + 3))) === 0;
      let gate;
      if (!toneEnabled && !noiseEnabled) gate = 1;
      else if (!noiseEnabled) gate = ch.out;
      else if (!toneEnabled) gate = this.noiseOut;
      else gate = ch.out & this.noiseOut;

      // Bit 4 of the volume register hands the channel to the envelope, and
      // the low four bits are the level it is otherwise held at: tested on the
      // masked nibble, bit 4 was never seen and a note the game gave to the
      // envelope was held at whatever the low nibble happened to say.
      const raw = r[8 + c];
      const vol = (raw & 0x10) ? (this.envVol & 0x0f) : (raw & 0x0f);
      sum += gate ? vol : 0;
    }

    // The chip's output is a level of current, and nought when no channel is
    // sounding: read as a swing about nought instead, an AY left at its reset
    // state made every sample of a 128K a -1, which the card's DC blocker had to
    // take away and which held the machine's beeper down against the bottom of
    // the sample.
    this.out = sum / 45;
    return this.out;
  }

  // The shape's bits: bit 3 continues, bit 2 attacks, bit 1 alternates, bit 0
  // holds. A shape that does not continue, one that holds, and one that
  // alternates and holds all run their first pass and then stay where it ended
  // (the envelope's hold is taken before its alternate, as a held shape is not
  // turned back); an alternating shape turns back, and one that repeats starts
  // its pass over again.
  envTick() {
    if (this.envHold) return;
    const shape = this.regs[13] & 0x0f;
    const cont = (shape & 8) !== 0;
    const attack = (shape & 4) !== 0;
    const alternate = (shape & 2) !== 0;
    const hold = (shape & 1) !== 0;

    if (!this.envStarted) {
      this.envStarted = true;
      this.envVol = attack ? 0 : 15;
      this.envDir = attack ? 1 : -1;
    }

    let v = this.envVol + this.envDir;
    if (v > 15 || v < 0) {
      if (!cont || hold) {
        this.envHold = true;
        v = attack ? 15 : 0;
      } else if (alternate) {
        this.envDir = -this.envDir;
        v = this.envDir > 0 ? 0 : 15;
      } else {
        v = attack ? 0 : 15;
      }
    }
    this.envVol = v;
  }

  // --- state (de)serialisation ----------------------------------------
  saveState() {
    return {
      regs: Array.from(this.regs),
      selected: this.selected,
      ch: this.ch.map((c) => ({ count: c.count, out: c.out })),
      noiseCount: this.noiseCount,
      noiseOut: this.noiseOut,
      lfsr: this.lfsr,
      envCount: this.envCount,
      envVol: this.envVol,
      envDir: this.envDir,
      envHold: this.envHold,
      envStarted: this.envStarted,
      out: this.out,
      writes: this.writes
    };
  }

  loadState(s) {
    this.regs.set(s.regs);
    this.selected = s.selected | 0;
    for (let i = 0; i < 3; i++) {
      this.ch[i].count = s.ch[i].count;
      this.ch[i].out = s.ch[i].out;
    }
    this.noiseCount = s.noiseCount;
    this.noiseOut = s.noiseOut;
    this.lfsr = s.lfsr;
    this.envCount = s.envCount;
    this.envVol = s.envVol;
    this.envDir = s.envDir;
    this.envHold = s.envHold;
    this.envStarted = s.envStarted;
    this.out = s.out || 0;
    this.writes = s.writes || 0;
  }
}
