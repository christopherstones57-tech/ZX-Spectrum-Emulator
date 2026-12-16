// The ZX Spectrum machine: memory paging, ULA, keyboard, tape and sound.
//
// The ULA raster is 448 x 312 pixels (224 T-states per line, two pixels per
// T-state, 312 lines). The paper occupies the middle 256 x 192 of it, exactly
// as it does on the real machine, so the border can be drawn with the same
// timing the game sets it.

import { Z80 } from './z80.js';
import { AY } from './ay.js';
import { Tape } from './tape.js';

export const RASTER_W = 448;
export const RASTER_H = 312;
const TSTATES_PER_LINE = 224;
const LINES = 312;
const FRAME_TSTATES = TSTATES_PER_LINE * LINES; // 69888
const PAPER_LEFT_PX = 96;
const PAPER_TOP_LINE = 64;
const CLOCK = 3500000;
const MAX_BORDER_EVENTS = 40000;
const SCREEN_BYTES = 6144 + 768; // pixel bytes, then the attributes
// The Sinclair ROM's tape loader: LD-BYTES at 0x0556, the edge waits and the
// sample loop after it up to 0x0605. The CPU spins in this loop for as long as
// it takes the EAR bit to change. The 128 editor ROM keeps the same routine at
// the same addresses, since 128 BASIC was built from 48 BASIC, so the 128's
// Tape Loader and its LOAD spin here too.
const LD_BYTES = 0x0556;
const LD_EDGE_END = 0x0605;
// The Sinclair ROM's character set: an eight-byte glyph for each character from
// the space (+20) to the © (+7F), which is the last 0x300 bytes of the ROM.
const CHARSET_AT = 0x3d00;

const PALETTE_RGB = [
  0x000000, 0x0000d7, 0xd70000, 0xd700d7, 0x00d700, 0x00d7d7, 0xd7d700, 0xd7d7d7,
  0x000000, 0x0000ff, 0xff0000, 0xff00ff, 0x00ff00, 0x00ffff, 0xffff00, 0xffffff
];
const PALETTE = new Uint32Array(16);
for (let i = 0; i < 16; i++) {
  const v = PALETTE_RGB[i];
  const r = (v >> 16) & 0xff, g = (v >> 8) & 0xff, b = v & 0xff;
  PALETTE[i] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
}

// What kind of ROM an image is, by the words it carries: 48 BASIC holds its
// error messages, the 128's editor ROM the words of its menu and of 128 BASIC.
//
// Every message of a Sinclair ROM ends on a character with its top bit set, which
// is how the ROM knows where the message ends and its printing routine stops — so
// that bit is taken off before the words are looked for, or not one of them would
// be found. 128 BASIC's reports are 48 BASIC's and more, so the 128's own words
// are looked for first: its editor ROM holds "Nonsense in BASIC" as well.
export function romKind(bytes) {
  let text = '';
  const chunk = 0x2000;
  for (let i = 0; i < bytes.length; i += chunk) {
    const part = new Uint8Array(bytes.subarray(i, i + chunk));
    for (let j = 0; j < part.length; j++) part[j] &= 0x7f;
    text += String.fromCharCode.apply(null, part);
  }
  if (text.indexOf('128 BASIC') >= 0 || text.indexOf('Calculator') >= 0) return '128';
  if (text.indexOf('Nonsense in BASIC') >= 0) return '48';
  return 'other';
}

export class Machine {
  constructor() {
    this.z80 = new Z80(this);
    this.ay = new AY();
    this.tape = new Tape();

    this.ram = new Uint8Array(128 * 1024);
    this.ramPages = [];
    for (let i = 0; i < 8; i++) this.ramPages.push(this.ram.subarray(i * 16384, (i + 1) * 16384));

    this.rom128 = null;
    this.rom48 = null;
    this.pages = [null, null, null, null];

    this.is128 = false;
    this.romSel = 1;
    this.ramBank = 0;
    this.screenBank = 5;
    this.locked = false;

    this.border = 7;
    this.beeper = 0;
    // How often the speaker bit has been flipped: a 48K game's tune is made of
    // these flips, so their rate says whether the tune is playing at all.
    this.beeperFlips = 0;
    this.ear = 0;
    this.keys = new Uint8Array(8);
    this.kempston = 0;
    // The ports the running program has read, with the value each was given.
    this.inPorts = new Map();

    this.frameCount = 0;
    this.frameStartTs = 0;
    this.tapeWanted = false;
    // True while the ROM's tape routine is running: a load is in progress.
    this.loading = false;
    // The last tight loop the machine sat in, and how long it has been there:
    // the menu shows where a machine that has stopped is waiting.
    this.loopLow = -32;
    this.loopFrames = 0;
    this.loopAt = -1;

    this.bTimes = new Int32Array(MAX_BORDER_EVENTS);
    this.bCols = new Uint8Array(MAX_BORDER_EVENTS);
    this.bCount = 0;
    // A running hash of the frame's border changes, which says whether the
    // border drawn last is still the border this frame asks for.
    this.borderMark = 0;

    // The picture the canvas was last given: the screen it was read from, the
    // border timeline, the flash phase and the colour carried into the frame.
    this.shownScreen = new Uint8Array(SCREEN_BYTES);
    this.shownRam = null;
    this.shownCrop = false;
    this.shownBorder = -1;
    this.shownFlash = -1;
    this.shownColour = -1;
    // The characters read off the screen: the ROMs the glyph table was built
    // from, and the table itself.
    this.glyphRoms = null;
    this.glyphs = null;

    this.sampleRate = 48000;
    this.tsPerSample = CLOCK / this.sampleRate;
    this.sampleAccum = 0;
    this.accumTime = 0;
    this.lastSampleTs = 0;
    this.onSample = null;

    this.updatePages();
  }

  // --- setup -----------------------------------------------------------
  setROMs(rom48, rom128) {
    this.rom48 = rom48 || null;
    this.rom128 = rom128 || null;
    if (this.is128 && !this.rom128) this.is128 = false;
    if (!this.is128 && !this.rom48) this.is128 = !!this.rom128;
  }

  setMachine(bits) {
    this.is128 = bits === 128;
    this.reset();
  }

  reset() {
    this.romSel = this.is128 ? 0 : 1;
    this.ramBank = 0;
    this.screenBank = 5;
    this.locked = false;
    this.border = 7;
    this.beeper = 0;
    this.beeperFlips = 0;
    this.ear = 0;
    this.kempston = 0;
    this.keys.fill(0);
    this.ay.reset();
    this.inPorts.clear();
    this.frameCount = 0;
    this.bCount = 0;
    // A machine that was just reset has not settled anywhere yet: where the last
    // one sat before it says nothing about this one.
    this.loopLow = -32;
    this.loopFrames = 0;
    this.loopAt = -1;
    this.sampleAccum = 0;
    this.accumTime = 0;
    const ts = this.z80.ts;
    this.z80.reset();
    this.z80.ts = ts;
    this.lastSampleTs = ts;
    this.frameStartTs = ts;
    this.updatePages();
  }

  updatePages() {
    const rom = this.is128 ? (this.romSel ? this.rom48 : this.rom128) : this.rom48;
    this.pages[0] = rom || EMPTY_ROM;
    if (this.is128) {
      this.pages[1] = this.ramPages[5];
      this.pages[2] = this.ramPages[2];
      this.pages[3] = this.ramPages[this.ramBank];
    } else {
      this.pages[1] = this.ramPages[0];
      this.pages[2] = this.ramPages[1];
      this.pages[3] = this.ramPages[2];
    }
  }

  // --- bus -------------------------------------------------------------
  read(addr) {
    return this.pages[addr >> 14][addr & 0x3fff];
  }

  write(addr, v) {
    const page = this.pages[addr >> 14];
    // ROM writes are ignored by the real hardware.
    if (page === this.pages[0]) return;
    page[addr & 0x3fff] = v;
  }

  readPort(port) {
    const value = this.readPortValue(port);
    this.noteInput(port, value);
    return value;
  }

  // Which ports the running program reads, and what each one gave it. A game that
  // ignores the stick is either reading a port nothing answers on, or reading none
  // at all, and the ones it does read say which of the two it is.
  noteInput(port, value) {
    const p = port & 0xffff;
    // The keyboard answers on every even port whose low byte is 0xFE, whichever
    // row its high byte picks: it is one device, and it is one line here.
    let key;
    if ((p & 0xff) === 0xfe && (p & 1) === 0) key = 0x00fe;
    else if ((p & 1) === 1) key = p;
    else return;
    if (!this.inPorts.has(key) && this.inPorts.size >= 6) {
      this.inPorts.delete(this.inPorts.keys().next().value);
    }
    this.inPorts.set(key, value);
  }

  readPortValue(port) {
    if ((port & 1) === 0) {
      // The cassette's EAR line idles high — a stopped player holds it there, as
      // an empty socket does — and only a tape that is running drives it. A game
      // that tests that bit to see whether a tape is talking takes its tape path
      // when it reads low, and then waits for a signal that never comes.
      this.ear = this.tape.playing ? this.tape.update(this.z80.ts) : 1;
      // Bits 7 and 5 float high; bit 6 is the tape input.
      let r = 0xbf | (this.ear << 6);
      const high = port >> 8;
      const keys = this.keys;
      for (let row = 0; row < 8; row++) {
        if ((high & (1 << row)) === 0) r &= ~keys[row];
      }
      return r & 0xff;
    }
    // The Kempston interface decodes A5 alone, so the stick answers on 0x1F and
    // on every other port that leaves that bit low, 0xDF among them. A game that
    // reads it there gets what the stick is doing; a port left to the floating
    // bus reads 0xFF, which is right, left, up, down and FIRE held down at once —
    // a player walking off on his own to a game that cannot be steered.
    if ((port & 0x0020) === 0) return this.kempston;
    if (this.is128) {
      if ((port & 0xc002) === 0xc000) return this.ay.read(false);
      if ((port & 0xc002) === 0x8000) return this.ay.read(true);
    }
    return 0xff;
  }

  writePort(port, v) {
    if ((port & 1) === 0) {
      const border = v & 0x07;
      if (border !== this.border) {
        this.border = border;
        this.recordBorder(border);
      }
      const level = (v & 0x10) ? 1 : 0;
      if (level !== this.beeper) this.beeperFlips++;
      this.beeper = level;
    }
    if (this.is128) {
      if ((port & 0xc002) === 0xc000) this.ay.write(false, v);
      else if ((port & 0xc002) === 0x8000) this.ay.write(true, v);
      if ((port & 0x8002) === 0) this.pageMemory(v);
    }
  }

  pageMemory(v) {
    if (this.locked) return;
    this.forcePage(v);
  }

  forcePage(v) {
    this.ramBank = v & 0x07;
    this.screenBank = (v & 0x08) ? 7 : 5;
    this.romSel = (v & 0x10) ? 1 : 0;
    this.locked = (v & 0x20) !== 0;
    this.pages[1] = this.ramPages[5];
    this.pages[2] = this.ramPages[2];
    this.pages[3] = this.ramPages[this.ramBank];
    this.pages[0] = this.romSel ? (this.rom48 || EMPTY_ROM) : (this.rom128 || EMPTY_ROM);
  }

  recordBorder(colour) {
    const t = this.z80.ts - this.frameStartTs;
    this.borderMark = ((this.borderMark * 31) + (t | 0) * 8 + colour) | 0;
    if (this.bCount >= MAX_BORDER_EVENTS) return;
    if (this.bCount > 0 && this.bTimes[this.bCount - 1] === t) {
      this.bCols[this.bCount - 1] = colour;
      return;
    }
    this.bTimes[this.bCount] = t;
    this.bCols[this.bCount] = colour;
    this.bCount++;
  }

  // --- running ---------------------------------------------------------
  runFrame() {
    // A frame is 69,888 T-states long, and it starts where the last one's
    // 69,888 ended, not where the CPU happened to stand: the instruction that
    // crosses a frame's end runs a few T-states past it, and a frame started
    // from the CPU's own place counted those past every frame — 21 T-states a
    // frame at the fifty a second is 1,000 more T-states a second than the
    // 3.5 MHz the machine is clocked at, which made 48,014 samples a second
    // where the card asks for 48,000, and the queue filled past the trim and
    // dropped 2,451 samples. The leftover of the last frame is carried into
    // the next rather than added to it.
    const start = this.frameStartTs;
    const end = start + FRAME_TSTATES;
    this.bCount = 0;
    this.borderMark = 0;
    this.z80.intRequested = true;
    while (this.z80.ts < end) {
      this.z80.step();
      if (this.z80.ts - start > 40) this.z80.intRequested = false;
      this.produceSamples();
    }
    this.frameStartTs = end;
    this.frameCount++;
    this.startTapeIfWanted();
    this.watchLoop();
  }

  // A machine that has stopped is sitting in a small loop of its own: where that
  // loop is says what it waits for, since the ROM's tape routine and the game's
  // own code are at different addresses. The menu shows the address, which is
  // what a report cannot say.
  watchLoop() {
    const pc = this.z80.pc;
    if (pc >= this.loopLow && pc < this.loopLow + 32) {
      this.loopFrames++;
    } else {
      this.loopLow = pc;
      this.loopFrames = 0;
    }
    // Two and a half seconds in the same 32 bytes is a machine going nowhere.
    this.loopAt = this.loopFrames > 120 ? this.loopLow : -1;
  }

  // A load is the ROM's own tape routine running with a tape to feed it. That
  // one is raced, since it only waits for edges the tape already holds; the
  // game's own code is left alone, so nothing stops, starts or races a tape
  // behind its back, as nothing did in 1982. Both Sinclair ROMs keep that
  // routine, so a 128 races its own editor ROM's load as a 48K races 48
  // BASIC's: a 128-only program's load would otherwise crawl at 50 Hz, taking
  // minutes where a 48K game's tape takes a second.
  startTapeIfWanted() {
    const tape = this.tape;
    const rom = this.pages[0];
    // The 48 BASIC ROM keeps its loader at these addresses, and so does the 128
    // editor ROM, which 128 BASIC was built from.
    const inRomLoader = (rom === this.rom48 || rom === this.rom128)
      && this.z80.pc >= LD_BYTES && this.z80.pc <= LD_EDGE_END;
    this.loading = inRomLoader && tape.playing;
    this.tapeWanted = inRomLoader && !tape.inserted;
    if (!inRomLoader || tape.playing || !tape.inserted) return;
    // A tape that has run to its end is rewound first, since the next part is
    // at the start of the tape, as the loading messages asked.
    if (tape.pos >= tape.durations.length - 1) tape.rewind();
    tape.play(this.z80.ts);
  }

  // One sample for every tsPerSample T-states the machine runs, with the time
  // left over carried into the next sample rather than dropped: a leftover
  // thrown away is a few percent of a second's samples, and a card given fewer
  // than it asks for is a queue that runs dry — a tune that crackles and stops.
  produceSamples() {
    const elapsed = this.z80.ts - this.lastSampleTs;
    if (elapsed <= 0) return;
    this.lastSampleTs = this.z80.ts;
    const period = this.tsPerSample;
    if (!(period > 0)) return;
    this.accumTime += elapsed;
    this.sampleAccum += elapsed * this.beeper;
    while (this.accumTime >= period) {
      const beeperLevel = this.sampleAccum / this.accumTime;
      this.accumTime -= period;
      this.sampleAccum -= beeperLevel * period;
      const ayLevel = this.is128 ? this.ay.step(period / 2) : 0;
      if (this.onSample) this.onSample((beeperLevel * 2 - 1) * 0.55 + ayLevel * 0.45);
    }
  }

  // --- rendering -------------------------------------------------------
  // Draw the frame into the picture buffer only when it would differ from the
  // picture already there, and say whether it drew. A game whose room and status
  // panel only change when the player moves would otherwise cost 139,776 pixels
  // and a canvas upload fifty times a second for a picture that is the same.
  present(out32, crop) {
    if (this.pictureUnchanged(crop)) return false;
    this.render(out32, crop);
    this.rememberPicture(crop);
    return true;
  }

  // The screen the ULA is showing: bank 5 (or 7) on a 128, the first page of
  // RAM on a 48.
  screenRam() {
    return this.is128
      ? (this.screenBank === 7 ? this.ramPages[7] : this.ramPages[5])
      : this.ramPages[0];
  }

  pictureUnchanged(crop) {
    if (crop !== this.shownCrop) return false;
    const scr = this.screenRam();
    if (scr !== this.shownRam) return false;
    const prev = this.shownScreen;
    for (let i = 0; i < SCREEN_BYTES; i++) {
      if (scr[i] !== prev[i]) return false;
    }
    if (((this.frameCount >> 4) & 1) !== this.shownFlash) return false;
    if (this.borderMark !== this.shownBorder) return false;
    return this.border === this.shownColour;
  }

  rememberPicture(crop) {
    const scr = this.screenRam();
    this.shownScreen.set(scr.subarray(0, SCREEN_BYTES));
    this.shownRam = scr;
    this.shownCrop = crop;
    this.shownFlash = (this.frameCount >> 4) & 1;
    this.shownBorder = this.borderMark;
    this.shownColour = this.border;
  }

  // The picture buffer is new or was painted over: the next frame is drawn whole.
  invalidate() {
    this.shownRam = null;
  }

  render(out32, crop) {
    if (crop) {
      this.renderPaper(out32, true);
    } else {
      this.renderBorder(out32);
      this.renderPaper(out32, false);
    }
  }

  renderBorder(out32) {
    let colour = this.border;
    let idx = 0;
    const times = this.bTimes, cols = this.bCols, count = this.bCount;
    // State before the first event of the frame is the colour carried in.
    if (count > 0 && times[0] === 0) { colour = cols[0]; idx = 1; }
    for (let line = 0; line < LINES; line++) {
      const lineStart = line * TSTATES_PER_LINE;
      const lineEnd = lineStart + TSTATES_PER_LINE;
      while (idx < count && times[idx] < lineStart) { colour = cols[idx]; idx++; }
      const rowOff = line * RASTER_W;
      let x = 0;
      let cur = colour;
      while (idx < count && times[idx] < lineEnd) {
        let px = Math.floor((times[idx] - lineStart) * 2);
        if (px > RASTER_W) px = RASTER_W;
        if (px > x) {
          out32.fill(PALETTE[cur], rowOff + x, rowOff + px);
          x = px;
        }
        cur = cols[idx];
        idx++;
      }
      out32.fill(PALETTE[cur], rowOff + x, rowOff + RASTER_W);
    }
  }

  renderPaper(out32, crop) {
    const scr = this.screenRam();
    const flash = (this.frameCount >> 4) & 1;
    const rowWidth = crop ? 256 : RASTER_W;
    const baseX = crop ? 0 : PAPER_LEFT_PX;
    const baseY = crop ? 0 : PAPER_TOP_LINE;
    for (let cy = 0; cy < 24; cy++) {
      for (let cx = 0; cx < 32; cx++) {
        const attr = scr[0x1800 + cy * 32 + cx];
        let ink = attr & 0x07;
        let paper = (attr >> 3) & 0x07;
        if (attr & 0x40) { ink |= 8; paper |= 8; }
        if ((attr & 0x80) && flash) { const t = ink; ink = paper; paper = t; }
        const inkCol = PALETTE[ink];
        const paperCol = PALETTE[paper];
        const yBase = cy * 8;
        for (let r = 0; r < 8; r++) {
          const y = yBase + r;
          const addr = ((y & 0xc0) << 5) | ((y & 0x07) << 8) | ((y & 0x38) << 2) | cx;
          const bits = scr[addr];
          const rowOff = (baseY + y) * rowWidth + baseX + cx * 8;
          if (bits === 0) {
            out32.fill(paperCol, rowOff, rowOff + 8);
          } else if (bits === 0xff) {
            out32.fill(inkCol, rowOff, rowOff + 8);
          } else {
            for (let b = 0; b < 8; b++) {
              out32[rowOff + b] = (bits & (0x80 >> b)) ? inkCol : paperCol;
            }
          }
        }
      }
    }
  }

  // The ROM's character set as a table from a glyph's eight bytes to the
  // character it is: the machine keeps pictures and no text at all, so a cell is
  // read by matching its bytes against the glyphs. The set begins with the space,
  // so the glyph of a character is that many glyphs in from it. The 128's editor
  // ROM and 48 BASIC carry the same characters for 32 to 127, and both are read
  // so a ROM that keeps its set elsewhere still matches.
  glyphTable() {
    const roms = [this.rom48, this.rom128, this.pages[0]];
    if (this.glyphRoms && roms.every((r, i) => r === this.glyphRoms[i])) return this.glyphs;
    const table = new Map();
    for (const rom of roms) {
      if (!rom || rom.length < CHARSET_AT + 96 * 8) continue;
      for (let code = 32; code < 128; code++) {
        let key = '';
        for (let i = 0; i < 8; i++) {
          key += String.fromCharCode(rom[CHARSET_AT + (code - 32) * 8 + i]);
        }
        if (!table.has(key)) table.set(key, String.fromCharCode(code));
      }
    }
    this.glyphRoms = roms;
    this.glyphs = table;
    return table;
  }

  // Text of the current screen, used to spot the 128's menu and the edit line:
  // each 8 x 8 cell is matched against the ROM's characters.
  screenText() {
    const scr = this.screenRam();
    const glyphs = this.glyphTable();
    const rows = [];
    for (let cy = 0; cy < 24; cy++) {
      let s = '';
      for (let cx = 0; cx < 32; cx++) {
        // A cell is in the block of 0x800 that its group of eight rows uses,
        // at the 0x20 band of its own row, and each of its eight pixel rows
        // is 0x100 further on.
        const base = ((cy & 0x18) << 8) | ((cy & 7) << 5) | cx;
        let key = '';
        for (let i = 0; i < 8; i++) key += String.fromCharCode(scr[base + (i << 8)]);
        const ch = glyphs.get(key);
        s += ch === undefined ? ' ' : ch;
      }
      rows.push(s);
    }
    return rows.join('\n');
  }

  // --- save states -----------------------------------------------------
  saveState() {
    const z = this.z80;
    return {
      version: 1,
      machine: this.is128 ? 128 : 48,
      cpu: {
        a: z.a, f: z.f, b: z.b, c: z.c, d: z.d, e: z.e, h: z.h, l: z.l,
        a_: z.a_, f_: z.f_, b_: z.b_, c_: z.c_, d_: z.d_, e_: z.e_, h_: z.h_, l_: z.l_,
        ix: z.ix, iy: z.iy, sp: z.sp, pc: z.pc, i: z.i, r: z.r,
        iff1: z.iff1, iff2: z.iff2, im: z.im, halted: z.halted, ts: z.ts
      },
      paging: {
        romSel: this.romSel, ramBank: this.ramBank,
        screenBank: this.screenBank, locked: this.locked
      },
      ram: b64(this.is128 ? this.ram : this.ram.subarray(0, 49152)),
      rom48: this.rom48 ? b64(this.rom48) : null,
      rom128: this.rom128 ? b64(this.rom128) : null,
      ay: this.ay.saveState(),
      border: this.border,
      beeper: this.beeper,
      frameCount: this.frameCount,
      tape: this.tape.durations
        ? { name: this.tape.name, size: this.tape.size, format: this.tape.format, pos: this.tape.pos, playing: this.tape.playing }
        : null
    };
  }

  loadState(s) {
    if (!s || s.version !== 1) throw new Error('Unsupported save state.');
    this.is128 = s.machine === 128;
    if (s.rom48) this.rom48 = unb64(s.rom48);
    if (s.rom128) this.rom128 = unb64(s.rom128);
    this.ram.set(unb64(s.ram));
    const z = this.z80;
    const c = s.cpu;
    z.a = c.a; z.f = c.f; z.b = c.b; z.c = c.c; z.d = c.d; z.e = c.e; z.h = c.h; z.l = c.l;
    z.a_ = c.a_; z.f_ = c.f_; z.b_ = c.b_; z.c_ = c.c_; z.d_ = c.d_; z.e_ = c.e_; z.h_ = c.h_; z.l_ = c.l_;
    z.ix = c.ix; z.iy = c.iy; z.sp = c.sp; z.pc = c.pc; z.i = c.i; z.r = c.r;
    z.iff1 = c.iff1; z.iff2 = c.iff2; z.im = c.im; z.halted = !!c.halted;
    z.ts = c.ts || 0;
    z.intRequested = false;
    z.eiDelay = 0;
    this.romSel = s.paging.romSel;
    this.ramBank = s.paging.ramBank;
    this.screenBank = s.paging.screenBank;
    this.locked = s.paging.locked;
    this.ay.loadState(s.ay);
    this.border = s.border;
    this.beeper = s.beeper;
    this.frameCount = s.frameCount || 0;
    if (s.tape && this.tape.durations && this.tape.name === s.tape.name) {
      this.tape.pos = s.tape.pos;
      this.tape.level = 0;
      this.tape.nextEdge = 0;
      this.tape.playing = false;
    }
    this.bCount = 0;
    this.sampleAccum = 0;
    this.accumTime = 0;
    this.lastSampleTs = this.z80.ts;
    // A state does not hold where a frame began: the next frame starts from
    // the CPU's own place here, so a boundary left at another run's frame is
    // never counted past it.
    this.frameStartTs = this.z80.ts;
    this.updatePages();
  }
}

// No ROM of the emulator's own stands in for a Sinclair ROM: a slot nothing was
// imported into is given this page of zeroes, which is a NOP for every byte and
// no program at all, so such a machine runs nothing and draws nothing.
const EMPTY_ROM = new Uint8Array(16384);

// --- base64 helpers ----------------------------------------------------
export function b64(bytes) {
  let s = '';
  const chunk = 0x8000;
  for (let i = 0; i < bytes.length; i += chunk) {
    s += String.fromCharCode.apply(null, bytes.subarray(i, i + chunk));
  }
  return btoa(s);
}

export function unb64(text) {
  const bin = atob(text);
  const out = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i++) out[i] = bin.charCodeAt(i);
  return out;
}
