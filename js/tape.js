// Tape emulation.
//
// TAP and TZX images are turned into one flat timeline of EAR level changes,
// timed in Z80 T-states. The ULA's EAR input (bit 6 of port 0xFE) then
// presents those levels as the CPU runs, so the ROM's own loading routine
// loads the tape exactly as it did from a cassette player — pilot tone,
// headers, checksums, loading stripes and all.

const CLOCK = 3500000; // 48K clock; close enough for tape timing

export class Tape {
  constructor() {
    this.durations = null; // Float64Array of T-states per segment
    this.levels = null;    // Uint8Array of EAR level during each segment
    this.playing = false;
    this.level = 0;
    this.pos = -1;         // index of the segment currently playing
    this.nextEdge = 0;     // absolute T-state at which it ends
    this.name = '';
    this.format = '';
    this.size = 0;
    this.reset();
  }

  reset() {
    this.durations = null;
    this.levels = null;
    this.playing = false;
    this.level = 0;
    this.pos = -1;
    this.nextEdge = 0;
    this.name = '';
    this.format = '';
    this.size = 0;
  }

  get inserted() { return !!this.durations; }

  // Seconds remaining is unknown up front; report how far through we are.
  progress() {
    if (!this.durations || !this.durations.length) return 0;
    return Math.max(0, Math.min(1, this.pos / this.durations.length));
  }

  rewind() {
    this.pos = -1;
    this.nextEdge = 0;
    this.level = 0;
    this.playing = false;
  }

  play(ts) {
    if (!this.durations || !this.durations.length) return false;
    // A tape already running keeps its place: starting it again would cut the
    // edge it is in the middle of waiting for.
    if (this.playing) return true;
    if (this.pos < 0) this.rewind();
    this.playing = true;
    if (this.pos === -1) {
      this.pos = 0;
      this.level = this.levels[0];
      this.nextEdge = ts + this.durations[0];
    } else {
      this.nextEdge = ts + (this.durations[this.pos] || 0);
    }
    return true;
  }

  stop() {
    this.playing = false;
  }

  // Advance the tape to the given T-state and return the EAR level.
  update(ts) {
    if (!this.playing) return this.level;
    let guard = 0;
    while (ts >= this.nextEdge) {
      this.pos++;
      if (this.pos >= this.durations.length) {
        this.playing = false;
        this.level = 0;
        return 0;
      }
      this.level = this.levels[this.pos];
      this.nextEdge += this.durations[this.pos];
      // A tape whose segments are all zero-length would never catch up: give up
    // on the backlog once instead of doing the whole tape on every read.
    if (++guard > 2000000) {
      this.nextEdge = ts;
      break;
    }

    }
    return this.level;
  }

  // --- image parsing ---------------------------------------------------
  loadTAP(bytes, name) {
    const segs = [];
    let pos = 0;
    while (pos + 2 <= bytes.length) {
      const len = bytes[pos] | (bytes[pos + 1] << 8);
      if (len < 2 || pos + 2 + len > bytes.length) break;
      const block = bytes.subarray(pos + 2, pos + 2 + len);
      this.addBlock(segs, block, 2168, 667, 735, 855, 1710, 1000);
      pos += 2 + len;
    }
    if (!segs.length) throw new Error('No tape blocks found in the TAP file.');
    this.finish(segs, name, 'TAP', bytes.length);
  }

  loadTZX(bytes, name) {
    const segs = [];
    let pos = 0;
    if (bytes.length < 10 || bytes[0] !== 0x5a || bytes[1] !== 0x58) {
      throw new Error('Not a TZX file.');
    }
    pos = 10;
    let loopStart = -1;
    let loops = 0;
    let guard = 0;
    while (pos < bytes.length && guard++ < 200000) {
      const id = bytes[pos++];
      switch (id) {
        case 0x10: { // standard speed data block
          this.need(bytes, pos, 4);
          const pause = bytes[pos] | (bytes[pos + 1] << 8);
          const len = bytes[pos + 2] | (bytes[pos + 3] << 8);
          pos += 4;
          this.need(bytes, pos, len);
          const block = bytes.subarray(pos, pos + len);
          pos += len;
          this.addBlock(segs, block, 2168, 667, 735, 855, 1710, pause);
          break;
        }
        case 0x11: { // turbo speed data block
          this.need(bytes, pos, 18);
          const pilotPulse = bytes[pos] | (bytes[pos + 1] << 8);
          const sync1 = bytes[pos + 2] | (bytes[pos + 3] << 8);
          const sync2 = bytes[pos + 4] | (bytes[pos + 5] << 8);
          const pilotCount = bytes[pos + 6] | (bytes[pos + 7] << 8);
          const bit0 = bytes[pos + 8] | (bytes[pos + 9] << 8);
          const bit1 = bytes[pos + 10] | (bytes[pos + 11] << 8);
          const pause = bytes[pos + 12] | (bytes[pos + 13] << 8);
          const usedBits = bytes[pos + 14];
          const len = (bytes[pos + 15] | (bytes[pos + 16] << 8) | (bytes[pos + 17] << 16));
          pos += 18;
          this.need(bytes, pos, len);
          const block = bytes.subarray(pos, pos + len);
          pos += len;
          this.addTurboBlock(segs, block, pilotPulse, sync1, sync2, pilotCount, bit0, bit1, usedBits, pause);
          break;
        }
        case 0x12: { // pure tone
          this.need(bytes, pos, 4);
          const len = bytes[pos] | (bytes[pos + 1] << 8);
          const count = bytes[pos + 2] | (bytes[pos + 3] << 8);
          pos += 4;
          for (let i = 0; i < count; i++) this.addPulse(segs, len);
          break;
        }
        case 0x13: { // pulse sequence
          this.need(bytes, pos, 2);
          const count = bytes[pos] | (bytes[pos + 1] << 8);
          pos += 2;
          for (let i = 0; i < count; i++) {
            this.need(bytes, pos, 2);
            this.addPulse(segs, bytes[pos] | (bytes[pos + 1] << 8));
            pos += 2;
          }
          break;
        }
        case 0x14: { // pure data block
          this.need(bytes, pos, 10);
          const bit0 = bytes[pos] | (bytes[pos + 1] << 8);
          const bit1 = bytes[pos + 2] | (bytes[pos + 3] << 8);
          const usedBits = bytes[pos + 4];
          const pause = bytes[pos + 5] | (bytes[pos + 6] << 8);
          const len = (bytes[pos + 7] | (bytes[pos + 8] << 8) | (bytes[pos + 9] << 16));
          pos += 10;
          this.need(bytes, pos, len);
          this.addData(segs, bytes.subarray(pos, pos + len), bit0, bit1,
            usedBits > 0 ? (len - 1) * 8 + usedBits : len * 8);
          pos += len;
          this.addSilence(segs, pause);
          break;
        }
        case 0x15: { // direct recording — skipped (cannot be replayed by a ULA)
          this.need(bytes, pos, 8);
          const len = (bytes[pos + 5] | (bytes[pos + 6] << 8) | (bytes[pos + 7] << 16));
          pos += 8 + len;
          break;
        }
        case 0x19: { // generalized data — not supported
          throw new Error('This TZX uses generalized data blocks, which are not supported.');
        }
        case 0x20: { // pause
          this.need(bytes, pos, 2);
          this.addSilence(segs, bytes[pos] | (bytes[pos + 1] << 8));
          pos += 2;
          break;
        }
        case 0x21: { // group start
          this.need(bytes, pos, 1);
          pos += 1 + bytes[pos];
          break;
        }
        case 0x22: break; // group end
        case 0x23: { // jump
          this.need(bytes, pos, 2);
          const rel = (bytes[pos] | (bytes[pos + 1] << 8)) << 16 >> 16;
          pos += 2 + rel;
          break;
        }
        case 0x24: { // loop start
          this.need(bytes, pos, 2);
          loops = bytes[pos] | (bytes[pos + 1] << 8);
          loopStart = pos + 2;
          pos += 2;
          break;
        }
        case 0x25: { // loop end
          this.need(bytes, pos, 2);
          const off = (bytes[pos] | (bytes[pos + 1] << 8)) << 16 >> 16;
          pos += 2;
          if (loops > 1 && loopStart >= 0) {
            loops--;
            pos = loopStart + off;
          }
          break;
        }
        case 0x26: { // call sequence — skipped
          this.need(bytes, pos, 2);
          const n = bytes[pos] | (bytes[pos + 1] << 8);
          pos += 2 + n * 2;
          break;
        }
        case 0x27: break; // return from sequence
        case 0x28: { // select block
          this.need(bytes, pos, 2);
          pos += 2 + bytes[pos];
          break;
        }
        case 0x2a: break; // stop the tape if in 48K mode
        case 0x2b: { // set signal level
          this.need(bytes, pos, 5);
          pos += 5;
          break;
        }
        case 0x30: { // text description
          this.need(bytes, pos, 1);
          const n = bytes[pos];
          pos += 1 + n;
          break;
        }
        case 0x31: { // message
          this.need(bytes, pos, 2);
          pos += 2 + bytes[pos];
          break;
        }
        case 0x32: { // archive info
          this.need(bytes, pos, 2);
          const n = bytes[pos] | (bytes[pos + 1] << 8);
          pos += 2 + n;
          break;
        }
        case 0x33: { // hardware type
          this.need(bytes, pos, 1);
          pos += 1 + bytes[pos] * 3;
          break;
        }
        case 0x34: pos += 8; break; // emulation info
        case 0x35: { // custom info
          this.need(bytes, pos, 20);
          const n = bytes[pos + 16] | (bytes[pos + 17] << 8) | (bytes[pos + 18] << 16) | (bytes[pos + 19] << 24);
          pos += 20 + n;
          break;
        }
        case 0x5a: { // glue block
          this.need(bytes, pos, 9);
          const n = (bytes[pos + 5] | (bytes[pos + 6] << 8) | (bytes[pos + 7] << 16) | (bytes[pos + 8] << 24));
          pos += 9 + n;
          break;
        }
        default:
          // Unknown block: stop, keeping what has been read so far.
          pos = bytes.length;
          break;
      }
    }
    if (!segs.length) throw new Error('No playable data found in the TZX file.');
    this.finish(segs, name, 'TZX', bytes.length);
  }

  need(bytes, pos, n) {
    if (pos + n > bytes.length) throw new Error('The tape image ends unexpectedly.');
  }

  addPulse(segs, len) {
    const last = segs.length ? segs[segs.length - 1] : null;
    const level = last ? (last.level ? 0 : 1) : 1;
    segs.push({ level, duration: len });
  }
  addSilence(segs, ms) {
    if (ms > 0) segs.push({ level: 0, duration: ms * CLOCK / 1000 });
  }
  // Add one TAP-style block: pilot tone, sync, data bits, then a pause.
  addBlock(segs, block, pilotPulse, sync1, sync2, bit0, bit1, pauseMs) {
    this.addPilot(segs, block[0] < 0x80 ? 8063 : 3223, pilotPulse);
    this.addPulse(segs, sync1);
    this.addPulse(segs, sync2);
    this.addData(segs, block, bit0, bit1, block.length * 8);
    this.addSilence(segs, pauseMs);
  }
  addTurboBlock(segs, block, pilotPulse, sync1, sync2, pilotCount, bit0, bit1, usedBits, pauseMs) {
    if (pilotCount > 0) this.addPilot(segs, pilotCount, pilotPulse);
    if (sync1) this.addPulse(segs, sync1);
    if (sync2) this.addPulse(segs, sync2);
    // usedBits counts only the bits that are used in the last byte.
    const bits = usedBits > 0 ? (block.length - 1) * 8 + usedBits : block.length * 8;
    this.addData(segs, block, bit0, bit1, bits);
    this.addSilence(segs, pauseMs);
  }
  addPilot(segs, count, pulse) {
    for (let i = 0; i < count; i++) this.addPulse(segs, pulse);
  }
  addData(segs, block, bit0, bit1, bits) {
    let done = 0;
    for (let i = 0; i < block.length && done < bits; i++) {
      const b = block[i];
      for (let bit = 7; bit >= 0 && done < bits; bit--, done++) {
        const len = (b >> bit) & 1 ? bit1 : bit0;
        this.addPulse(segs, len);
        this.addPulse(segs, len);
      }
    }
  }
  finish(segs, name, format, size) {
    const durations = new Float64Array(segs.length);
    const levels = new Uint8Array(segs.length);
    for (let i = 0; i < segs.length; i++) {
      durations[i] = segs[i].duration;
      levels[i] = segs[i].level;
    }
    this.durations = durations;
    this.levels = levels;
    this.name = name || 'tape';
    this.format = format;
    this.size = size;
    this.pos = -1;
    this.nextEdge = 0;
    this.level = 0;
    this.playing = false;
  }

  // --- state (de)serialisation ----------------------------------------
  saveState() {
    return {
      name: this.name,
      format: this.format,
      size: this.size,
      playing: this.playing,
      level: this.level,
      pos: this.pos,
      nextEdge: this.nextEdge,
      durations: this.durations ? Array.from(this.durations) : null,
      levels: this.levels ? Array.from(this.levels) : null
    };
  }
  loadState(state) {
    this.name = state.name || '';
    this.format = state.format || '';
    this.size = state.size || 0;
    this.playing = !!state.playing;
    this.level = state.level || 0;
    this.pos = state.pos != null ? state.pos : -1;
    this.nextEdge = state.nextEdge || 0;
    this.durations = state.durations ? Float64Array.from(state.durations) : null;
    this.levels = state.levels ? Uint8Array.from(state.levels) : null;
  }
}
