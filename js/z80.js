// Zilog Z80 CPU core, as used by the ZX Spectrum (3.5 MHz / 3.546894 MHz).
// Registers are stored as plain numbers: 8-bit registers 0..255, pairs 0..65535.
// The CPU counts T-states in `ts`; the machine drives the frame clock from it.

export const S = 0x80; // sign
export const Z = 0x40; // zero
export const Y = 0x20; // undocumented bit 5
export const H = 0x10; // half carry
export const X = 0x08; // undocumented bit 3
export const P = 0x04; // parity / overflow
export const N = 0x02; // add / subtract
export const C = 0x01; // carry

// S, Z, Y and X for a byte value.
const SZ53 = new Uint8Array(256);
// Parity flag (0 or P) for a byte value.
const PAR = new Uint8Array(256);
for (let i = 0; i < 256; i++) {
  SZ53[i] = (i & 0xa8) | (i === 0 ? Z : 0);
  let v = i;
  let p = 0;
  while (v) {
    p ^= v & 1;
    v >>= 1;
  }
  PAR[i] = p ? 0 : P;
}

export class Z80 {
  constructor(bus) {
    this.bus = bus;
    this.reset();
  }

  reset() {
    this.a = 0xff; this.f = 0xff;
    this.b = 0x00; this.c = 0x00;
    this.d = 0x00; this.e = 0x00;
    this.h = 0x00; this.l = 0x00;
    this.a_ = 0x00; this.f_ = 0x00;
    this.b_ = 0x00; this.c_ = 0x00;
    this.d_ = 0x00; this.e_ = 0x00;
    this.h_ = 0x00; this.l_ = 0x00;
    this.ix = 0x0000;
    this.iy = 0x0000;
    this.sp = 0xffff;
    this.pc = 0x0000;
    this.i = 0x00;
    this.r = 0x00;
    this.iff1 = 0;
    this.iff2 = 0;
    this.im = 0;
    this.halted = false;
    this.intRequested = false;
    this.eiDelay = 0;
    this.ts = 0;
  }

  // --- register pairs -------------------------------------------------
  hl() { return (this.h << 8) | this.l; }
  setHL(v) { v &= 0xffff; this.h = (v >> 8) & 0xff; this.l = v & 0xff; }
  bc() { return (this.b << 8) | this.c; }
  setBC(v) { v &= 0xffff; this.b = (v >> 8) & 0xff; this.c = v & 0xff; }
  de() { return (this.d << 8) | this.e; }
  setDE(v) { v &= 0xffff; this.d = (v >> 8) & 0xff; this.e = v & 0xff; }
  indexValue(which) { return which === 1 ? this.ix : this.iy; }
  setIndex(which, v) { v &= 0xffff; if (which === 1) this.ix = v; else this.iy = v; }
  idxHL(which) { return which ? this.indexValue(which) : this.hl(); }
  setIdxHL(which, v) { if (which) this.setIndex(which, v); else this.setHL(v); }

  // --- bus helpers ----------------------------------------------------
  fetchByte() {
    const v = this.bus.read(this.pc);
    this.pc = (this.pc + 1) & 0xffff;
    return v;
  }
  // An opcode fetch is an M1 cycle, which bumps R.
  fetchOpcode() {
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f);
    return this.fetchByte();
  }
  fetch16() {
    const v = this.bus.read(this.pc) | (this.bus.read((this.pc + 1) & 0xffff) << 8);
    this.pc = (this.pc + 2) & 0xffff;
    return v;
  }
  push(v) {
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, (v >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, v & 0xff);
  }
  pop() {
    const lo = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    const hi = this.bus.read(this.sp);
    this.sp = (this.sp + 1) & 0xffff;
    return (hi << 8) | lo;
  }

  // --- flagged arithmetic ---------------------------------------------
  add8(a, v) {
    const sum = a + v;
    const res = sum & 0xff;
    this.f = SZ53[res]
      | (sum > 0xff ? C : 0)
      | (((a & 0x0f) + (v & 0x0f)) > 0x0f ? H : 0)
      | (((a ^ res) & (v ^ res) & 0x80) >> 5);
    return res;
  }
  adc8(a, v) {
    const c = this.f & C;
    const sum = a + v + c;
    const res = sum & 0xff;
    this.f = SZ53[res]
      | (sum > 0xff ? C : 0)
      | (((a & 0x0f) + (v & 0x0f) + c) > 0x0f ? H : 0)
      | (((a ^ res) & (v ^ res) & 0x80) >> 5);
    return res;
  }
  sub8(a, v) {
    const res = (a - v) & 0xff;
    this.f = SZ53[res]
      | ((a - v) < 0 ? C : 0)
      | (((a & 0x0f) - (v & 0x0f)) < 0 ? H : 0)
      | (((a ^ v) & (a ^ res) & 0x80) >> 5)
      | N;
    return res;
  }
  sbc8(a, v) {
    const c = this.f & C;
    const res = (a - v - c) & 0xff;
    this.f = SZ53[res]
      | ((a - v - c) < 0 ? C : 0)
      | (((a & 0x0f) - (v & 0x0f) - c) < 0 ? H : 0)
      | (((a ^ v) & (a ^ res) & 0x80) >> 5)
      | N;
    return res;
  }
  inc8(v) {
    const res = (v + 1) & 0xff;
    this.f = (this.f & C) | SZ53[res]
      | ((v & 0x0f) === 0x0f ? H : 0)
      | (res === 0x80 ? P : 0);
    return res;
  }
  dec8(v) {
    const res = (v - 1) & 0xff;
    this.f = (this.f & C) | SZ53[res]
      | ((v & 0x0f) === 0 ? H : 0)
      | (res === 0x7f ? P : 0)
      | N;
    return res;
  }
  addHL(which, v) {
    const hl = this.idxHL(which);
    const sum = hl + v;
    const res = sum & 0xffff;
    this.f = (this.f & (S | Z | P))
      | (((hl & 0x0fff) + (v & 0x0fff)) > 0x0fff ? H : 0)
      | (sum > 0xffff ? C : 0)
      | ((res >> 8) & (Y | X));
    this.setIdxHL(which, res);
  }
  adcHL(v) {
    const c = this.f & C;
    const hl = this.hl();
    const sum = hl + v + c;
    const res = sum & 0xffff;
    this.f = ((res >> 8) & (S | Y | X))
      | (res === 0 ? Z : 0)
      | (((hl & 0x0fff) + (v & 0x0fff) + c) > 0x0fff ? H : 0)
      | (sum > 0xffff ? C : 0)
      | (((~(hl ^ v)) & (hl ^ res) & 0x8000) ? P : 0);
    this.setHL(res);
  }
  sbcHL(v) {
    const c = this.f & C;
    const hl = this.hl();
    const diff = hl - v - c;
    const res = diff & 0xffff;
    this.f = ((res >> 8) & (S | Y | X))
      | (res === 0 ? Z : 0)
      | (((hl & 0x0fff) - (v & 0x0fff) - c) < 0 ? H : 0)
      | (diff < 0 ? C : 0)
      | (((hl ^ v) & (hl ^ res) & 0x8000) ? P : 0)
      | N;
    this.setHL(res);
  }
  daa() {
    const oldA = this.a;
    const f = this.f;
    let correction = 0;
    let carry = f & C;
    if ((f & H) || (oldA & 0x0f) > 9) correction |= 0x06;
    if ((f & C) || oldA > 0x99) { correction |= 0x60; carry = C; }
    const a = (f & N) ? (oldA - correction) & 0xff : (oldA + correction) & 0xff;
    this.a = a;
    this.f = SZ53[a] | PAR[a] | carry | ((oldA ^ a) & H) | (f & N);
  }

  alu(kind, v) {
    switch (kind) {
      case 0: this.a = this.add8(this.a, v); break;
      case 1: this.a = this.adc8(this.a, v); break;
      case 2: this.a = this.sub8(this.a, v); break;
      case 3: this.a = this.sbc8(this.a, v); break;
      case 4: this.a &= v; this.f = SZ53[this.a] | PAR[this.a] | H; break;
      case 5: this.a ^= v; this.f = SZ53[this.a] | PAR[this.a]; break;
      case 6: this.a |= v; this.f = SZ53[this.a] | PAR[this.a]; break;
      default: this.sub8(this.a, v); break; // CP
    }
  }

  cond(cc) {
    switch (cc) {
      case 0: return (this.f & Z) === 0;
      case 1: return (this.f & Z) !== 0;
      case 2: return (this.f & C) === 0;
      case 3: return (this.f & C) !== 0;
      case 4: return (this.f & P) === 0;
      case 5: return (this.f & P) !== 0;
      case 6: return (this.f & S) === 0;
      default: return (this.f & S) !== 0;
    }
  }

  // --- register access by opcode field ---------------------------------
  getReg(i, idx, addr) {
    switch (i) {
      case 0: return this.b;
      case 1: return this.c;
      case 2: return this.d;
      case 3: return this.e;
      case 4: return idx === 1 ? (this.ix >> 8) & 0xff : idx === 2 ? (this.iy >> 8) & 0xff : this.h;
      case 5: return idx === 1 ? this.ix & 0xff : idx === 2 ? this.iy & 0xff : this.l;
      case 6: return this.bus.read(addr);
      default: return this.a;
    }
  }
  setReg(i, v, idx, addr) {
    v &= 0xff;
    switch (i) {
      case 0: this.b = v; break;
      case 1: this.c = v; break;
      case 2: this.d = v; break;
      case 3: this.e = v; break;
      case 4:
        if (idx === 1) this.ix = (this.ix & 0x00ff) | (v << 8);
        else if (idx === 2) this.iy = (this.iy & 0x00ff) | (v << 8);
        else this.h = v;
        break;
      case 5:
        if (idx === 1) this.ix = (this.ix & 0xff00) | v;
        else if (idx === 2) this.iy = (this.iy & 0xff00) | v;
        else this.l = v;
        break;
      case 6: this.bus.write(addr, v); break;
      default: this.a = v; break;
    }
  }

  // --- interrupts ------------------------------------------------------
  takeInterrupt() {
    this.iff1 = 0;
    this.iff2 = 0;
    this.r = (this.r & 0x80) | ((this.r + 1) & 0x7f);
    if (this.halted) {
      this.halted = false;
      this.pc = (this.pc + 1) & 0xffff;
    }
    this.ts += 7;
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, (this.pc >> 8) & 0xff);
    this.sp = (this.sp - 1) & 0xffff;
    this.bus.write(this.sp, this.pc & 0xff);
    if (this.im === 2) {
      // The Spectrum's ULA leaves the data bus floating high on acknowledge.
      const vector = ((this.i << 8) | 0xff) & 0xffff;
      this.pc = this.bus.read(vector) | (this.bus.read((vector + 1) & 0xffff) << 8);
      this.ts += 19;
    } else {
      this.pc = 0x0038;
      this.ts += 13;
    }
  }

  // --- one instruction -------------------------------------------------
  step() {
    if (this.intRequested) {
      if (this.iff1 && this.eiDelay === 0) {
        this.intRequested = false;
        this.takeInterrupt();
        return;
      }
      // An interrupt disabled, or not yet enabled after EI, stays pending
      // until the frame's interrupt pulse has passed.
      if (this.halted) {
        this.ts += 4;
        return;
      }
    }
    if (this.halted) {
      this.ts += 4;
      return;
    }
    const op = this.fetchOpcode();
    if (this.eiDelay > 0) this.eiDelay--;
    this.execute(op);
  }

  execute(op) {
    switch (op) {
      case 0xcb: this.execCB(); return;
      case 0xdd: this.execPrefix(1); return;
      case 0xed: this.execED(); return;
      case 0xfd: this.execPrefix(2); return;
      default: this.execMain(op, 0); return;
    }
  }

  execPrefix(which) {
    let op = this.fetchOpcode();
    // A run of DD/FD bytes takes the last prefix, and a real Z80 never leaves
    // this loop: a program that derails into such bytes would freeze the page
    // for good, so a run longer than any program uses is taken as an
    // instruction of its own.
    let guard = 0;
    while (op === 0xdd || op === 0xfd) {
      which = op === 0xdd ? 1 : 2;
      this.ts += 4;            // each prefix is an M1 fetch of its own
      op = this.fetchOpcode();
      if (++guard > 4) { this.ts += 8; return; }
    }
    if (op === 0xcb) { this.execIndexCB(which); return; }
    if (op === 0xed) { this.ts += 4; this.execED(); return; }
    // The prefix is an M1 fetch of four T-states for every instruction that
    // does not reach memory through (IX+d) / (IY+d): an indexed memory form
    // counts the prefix in its own timing (19, 23, and 20 or 23 for the
    // indexed CB forms), while every other prefixed instruction is four
    // T-states longer than the unprefixed one it stands for.
    if (!this.usesIndexedMem(op)) this.ts += 4;
    this.execMain(op, which);
  }

  // Does this opcode read or write memory through (HL) / (IX+d)?
  usesIndexedMem(op) {
    if (op === 0x34 || op === 0x35 || op === 0x36) return true;
    if (op >= 0x40 && op <= 0x7f) {
      if (op === 0x76) return false;
      return (op & 7) === 6 || ((op >> 3) & 7) === 6;
    }
    if (op >= 0x80 && op <= 0xbf) return (op & 7) === 6;
    return false;
  }

  execMain(op, idx) {
    let addr = idx ? 0 : this.hl();
    // An opcode that goes through (IX+d) / (IY+d) keeps the displacement
    // byte, and its other register is the plain H or L rather than IXH/IXL.
    let indexed = false;
    if (idx && this.usesIndexedMem(op)) {
      const d = this.fetchByte();
      const off = (d << 24) >> 24;
      addr = (this.indexValue(idx) + off) & 0xffff;
      indexed = true;
    }

    const grp = op >> 6;

    if (grp === 1) {
      if (op === 0x76) { // HALT
        this.halted = true;
        this.pc = (this.pc - 1) & 0xffff;
        this.ts += 4;
        return;
      }
      const dst = (op >> 3) & 7;
      const src = op & 7;
      // IXH/IXL (or IYH/IYL) stand in for H and L only when the instruction
      // does not touch memory through the index register.
      const ri = indexed ? 0 : idx;
      this.setReg(dst, this.getReg(src, ri, addr), ri, addr);
      if (dst === 6 || src === 6) this.ts += idx ? 19 : 7;
      else this.ts += 4;
      return;
    }

    if (grp === 2) {
      const kind = (op >> 3) & 7;
      const src = op & 7;
      this.alu(kind, this.getReg(src, idx, addr));
      this.ts += src === 6 ? (idx ? 19 : 7) : 4;
      return;
    }

    switch (op) {
      case 0x00: this.ts += 4; return; // NOP

      case 0x01: { const v = this.fetch16(); this.b = (v >> 8) & 0xff; this.c = v & 0xff; this.ts += 10; return; }
      case 0x11: { const v = this.fetch16(); this.d = (v >> 8) & 0xff; this.e = v & 0xff; this.ts += 10; return; }
      case 0x21: { const v = this.fetch16(); this.setIdxHL(idx, v); this.ts += 10; return; }
      case 0x31: this.sp = this.fetch16(); this.ts += 10; return;

      case 0x02: this.bus.write(this.bc(), this.a); this.ts += 7; return;
      case 0x12: this.bus.write(this.de(), this.a); this.ts += 7; return;
      case 0x0a: this.a = this.bus.read(this.bc()); this.ts += 7; return;
      case 0x1a: this.a = this.bus.read(this.de()); this.ts += 7; return;

      case 0x03: this.setBC(this.bc() + 1); this.ts += 6; return;
      case 0x13: this.setDE(this.de() + 1); this.ts += 6; return;
      case 0x23: this.setIdxHL(idx, this.idxHL(idx) + 1); this.ts += 6; return;
      case 0x33: this.sp = (this.sp + 1) & 0xffff; this.ts += 6; return;
      case 0x0b: this.setBC(this.bc() - 1); this.ts += 6; return;
      case 0x1b: this.setDE(this.de() - 1); this.ts += 6; return;
      case 0x2b: this.setIdxHL(idx, this.idxHL(idx) - 1); this.ts += 6; return;
      case 0x3b: this.sp = (this.sp - 1) & 0xffff; this.ts += 6; return;

      case 0x04: case 0x0c: case 0x14: case 0x1c:
      case 0x24: case 0x2c: case 0x34: case 0x3c: {
        const i = (op >> 3) & 7;
        this.setReg(i, this.inc8(this.getReg(i, idx, addr)), idx, addr);
        this.ts += i === 6 ? (idx ? 23 : 11) : 4;
        return;
      }
      case 0x05: case 0x0d: case 0x15: case 0x1d:
      case 0x25: case 0x2d: case 0x35: case 0x3d: {
        const i = (op >> 3) & 7;
        this.setReg(i, this.dec8(this.getReg(i, idx, addr)), idx, addr);
        this.ts += i === 6 ? (idx ? 23 : 11) : 4;
        return;
      }
      case 0x06: case 0x0e: case 0x16: case 0x1e:
      case 0x26: case 0x2e: case 0x36: case 0x3e: {
        const i = (op >> 3) & 7;
        const v = this.fetchByte();
        this.setReg(i, v, idx, addr);
        this.ts += i === 6 ? (idx ? 19 : 10) : 7;
        return;
      }

      case 0x07: {
        const a = this.a;
        const c = a >> 7;
        this.a = ((a << 1) | c) & 0xff;
        this.f = (this.f & (S | Z | P)) | (this.a & (Y | X)) | c;
        this.ts += 4;
        return;
      }
      case 0x0f: {
        const a = this.a;
        const c = a & 1;
        this.a = ((a >> 1) | (c << 7)) & 0xff;
        this.f = (this.f & (S | Z | P)) | (this.a & (Y | X)) | c;
        this.ts += 4;
        return;
      }
      case 0x17: {
        const a = this.a;
        const c = a >> 7;
        this.a = ((a << 1) | (this.f & C)) & 0xff;
        this.f = (this.f & (S | Z | P)) | (this.a & (Y | X)) | c;
        this.ts += 4;
        return;
      }
      case 0x1f: {
        const a = this.a;
        const c = a & 1;
        this.a = ((a >> 1) | ((this.f & C) << 7)) & 0xff;
        this.f = (this.f & (S | Z | P)) | (this.a & (Y | X)) | c;
        this.ts += 4;
        return;
      }
      case 0x08: {
        const a = this.a, f = this.f;
        this.a = this.a_; this.f = this.f_;
        this.a_ = a; this.f_ = f;
        this.ts += 4;
        return;
      }
      case 0x10: { // DJNZ
        const b = (this.b - 1) & 0xff;
        this.b = b;
        const d = this.fetchByte();
        if (b !== 0) {
          this.pc = (this.pc + ((d << 24) >> 24)) & 0xffff;
          this.ts += 13;
        } else {
          this.ts += 8;
        }
        return;
      }
      case 0x18: {
        const d = this.fetchByte();
        this.pc = (this.pc + ((d << 24) >> 24)) & 0xffff;
        this.ts += 12;
        return;
      }
      case 0x20: case 0x28: case 0x30: case 0x38: {
        const d = this.fetchByte();
        if (this.cond((op >> 3) & 3)) {
          this.pc = (this.pc + ((d << 24) >> 24)) & 0xffff;
          this.ts += 12;
        } else {
          this.ts += 7;
        }
        return;
      }
      case 0x09: case 0x19: case 0x29: case 0x39: {
        const p = (op >> 4) & 3;
        const v = p === 0 ? this.bc() : p === 1 ? this.de() : p === 2 ? this.idxHL(idx) : this.sp;
        this.addHL(idx, v);
        this.ts += 11;
        return;
      }

      case 0x22: {
        const a = this.fetch16();
        const v = this.idxHL(idx);
        this.bus.write(a, v & 0xff);
        this.bus.write((a + 1) & 0xffff, (v >> 8) & 0xff);
        this.ts += 16;
        return;
      }
      case 0x2a: {
        const a = this.fetch16();
        const v = this.bus.read(a) | (this.bus.read((a + 1) & 0xffff) << 8);
        this.setIdxHL(idx, v);
        this.ts += 16;
        return;
      }
      case 0x32: {
        const a = this.fetch16();
        this.bus.write(a, this.a);
        this.ts += 13;
        return;
      }
      case 0x3a: {
        const a = this.fetch16();
        this.a = this.bus.read(a);
        this.ts += 13;
        return;
      }

      case 0x27: this.daa(); this.ts += 4; return;
      case 0x2f:
        this.a = (~this.a) & 0xff;
        this.f = (this.f & (S | Z | P | C)) | H | N | (this.a & (Y | X));
        this.ts += 4;
        return;
      case 0x37:
        this.f = (this.f & (S | Z | P)) | C | (this.a & (Y | X));
        this.ts += 4;
        return;
      case 0x3f: {
        const f = this.f;
        this.f = (f & (S | Z | P)) | ((f & C) ? H : C) | (this.a & (Y | X));
        this.ts += 4;
        return;
      }

      case 0xc0: case 0xc8: case 0xd0: case 0xd8:
      case 0xe0: case 0xe8: case 0xf0: case 0xf8: {
        if (this.cond((op >> 3) & 7)) { this.pc = this.pop(); this.ts += 11; }
        else this.ts += 5;
        return;
      }
      case 0xc9: this.pc = this.pop(); this.ts += 10; return;
      case 0xc1: case 0xd1: case 0xe1: case 0xf1: {
        const p = (op >> 4) & 3;
        const v = this.pop();
        if (p === 0) this.setBC(v);
        else if (p === 1) this.setDE(v);
        else if (p === 2) this.setIdxHL(idx, v);
        else { this.a = (v >> 8) & 0xff; this.f = v & 0xff; }
        this.ts += 10;
        return;
      }
      case 0xc5: case 0xd5: case 0xe5: case 0xf5: {
        const p = (op >> 4) & 3;
        const v = p === 0 ? this.bc() : p === 1 ? this.de() : p === 2 ? this.idxHL(idx) : ((this.a << 8) | this.f);
        this.push(v);
        this.ts += 11;
        return;
      }
      case 0xc2: case 0xca: case 0xd2: case 0xda:
      case 0xe2: case 0xea: case 0xf2: case 0xfa: {
        const a = this.fetch16();
        if (this.cond((op >> 3) & 7)) this.pc = a;
        this.ts += 10;
        return;
      }
      case 0xc3: this.pc = this.fetch16(); this.ts += 10; return;
      case 0xc4: case 0xcc: case 0xd4: case 0xdc:
      case 0xe4: case 0xec: case 0xf4: case 0xfc: {
        const a = this.fetch16();
        if (this.cond((op >> 3) & 7)) {
          this.push(this.pc);
          this.pc = a;
          this.ts += 17;
        } else {
          this.ts += 10;
        }
        return;
      }
      case 0xcd: {
        const a = this.fetch16();
        this.push(this.pc);
        this.pc = a;
        this.ts += 17;
        return;
      }
      case 0xc6: case 0xce: case 0xd6: case 0xde:
      case 0xe6: case 0xee: case 0xf6: case 0xfe: {
        this.alu((op >> 3) & 7, this.fetchByte());
        this.ts += 7;
        return;
      }
      case 0xc7: case 0xcf: case 0xd7: case 0xdf:
      case 0xe7: case 0xef: case 0xf7: case 0xff: {
        this.push(this.pc);
        this.pc = op & 0x38;
        this.ts += 11;
        return;
      }

      case 0xd3: {
        const p = this.fetchByte();
        this.bus.writePort((this.a << 8) | p, this.a);
        this.ts += 11;
        return;
      }
      case 0xdb: {
        const p = this.fetchByte();
        this.a = this.bus.readPort((this.a << 8) | p);
        this.ts += 11;
        return;
      }
      case 0xd9: { // EXX
        const b = this.b, c = this.c, d = this.d, e = this.e, h = this.h, l = this.l;
        this.b = this.b_; this.c = this.c_;
        this.d = this.d_; this.e = this.e_;
        this.h = this.h_; this.l = this.l_;
        this.b_ = b; this.c_ = c;
        this.d_ = d; this.e_ = e;
        this.h_ = h; this.l_ = l;
        this.ts += 4;
        return;
      }
      case 0xe3: { // EX (SP),HL / IX / IY
        const sp = this.sp;
        const lo = this.bus.read(sp);
        const hi = this.bus.read((sp + 1) & 0xffff);
        const v = this.idxHL(idx);
        this.bus.write(sp, v & 0xff);
        this.bus.write((sp + 1) & 0xffff, (v >> 8) & 0xff);
        this.setIdxHL(idx, (hi << 8) | lo);
        this.ts += 19;
        return;
      }
      case 0xe9: this.pc = this.idxHL(idx); this.ts += 4; return;
      case 0xeb: { // EX DE,HL
        const d = this.d, e = this.e;
        this.d = this.h; this.e = this.l;
        this.h = d; this.l = e;
        this.ts += 4;
        return;
      }
      case 0xf3: this.iff1 = 0; this.iff2 = 0; this.ts += 4; return;
      case 0xfb: this.iff1 = 1; this.iff2 = 1; this.eiDelay = 1; this.ts += 4; return;
      case 0xf9: this.sp = this.idxHL(idx); this.ts += 6; return;

      default: this.ts += 4; return;
    }
  }

  // --- CB prefix -------------------------------------------------------
  cbShift(kind, v) {
    let c;
    switch (kind) {
      case 0: c = v >> 7; v = ((v << 1) | c) & 0xff; break;               // RLC
      case 1: c = v & 1; v = (v >> 1) | (c << 7); break;                    // RRC
      case 2: c = v >> 7; v = ((v << 1) | (this.f & C)) & 0xff; break;       // RL
      case 3: c = v & 1; v = (v >> 1) | ((this.f & C) << 7); break;          // RR
      case 4: c = v >> 7; v = (v << 1) & 0xff; break;                        // SLA
      case 5: c = v & 1; v = (v >> 1) | (v & 0x80); break;                    // SRA
      case 6: c = v >> 7; v = ((v << 1) | 1) & 0xff; break;                   // SLL
      default: c = v & 1; v = v >> 1; break;                                  // SRL
    }
    this.f = SZ53[v] | PAR[v] | c;
    return v;
  }

  execCB() {
    const cb = this.fetchOpcode();
    const r = cb & 7;
    const bit = (cb >> 3) & 7;
    const grp = cb >> 6;
    const addr = this.hl();
    let v = r === 6 ? this.bus.read(addr) : this.getReg(r, 0, 0);

    if (grp === 1) { // BIT
      this.f = (this.f & C) | H
        | ((v & (1 << bit)) ? 0 : (Z | P))
        | ((bit === 7 && (v & 0x80)) ? S : 0)
        | (v & (Y | X));
      this.ts += r === 6 ? 12 : 8;
      return;
    }
    if (grp === 0) v = this.cbShift(bit, v);
    else if (grp === 2) v &= ~(1 << bit) & 0xff;
    else v |= (1 << bit) & 0xff;
    if (r === 6) this.bus.write(addr, v);
    else this.setReg(r, v, 0, 0);
    this.ts += r === 6 ? 15 : 8;
  }

  // --- DD CB / FD CB ---------------------------------------------------
  execIndexCB(which) {
    const d = this.fetchByte();
    const cb = this.fetchOpcode();
    const off = (d << 24) >> 24;
    const ea = (this.indexValue(which) + off) & 0xffff;
    const r = cb & 7;
    const bit = (cb >> 3) & 7;
    const grp = cb >> 6;
    let v = this.bus.read(ea);

    if (grp === 1) { // BIT (IX+d)
      this.f = (this.f & C) | H
        | ((v & (1 << bit)) ? 0 : (Z | P))
        | ((bit === 7 && (v & 0x80)) ? S : 0)
        | ((ea >> 8) & (Y | X));
      this.ts += 20;
      return;
    }
    if (grp === 0) v = this.cbShift(bit, v);
    else if (grp === 2) v &= ~(1 << bit) & 0xff;
    else v |= (1 << bit) & 0xff;
    this.bus.write(ea, v);
    // Undocumented: the result is also copied into the register field.
    if (r !== 6) this.setReg(r, v, 0, 0);
    this.ts += 23;
  }

  // --- ED prefix -------------------------------------------------------
  rld() {
    const hl = this.hl();
    const v = this.bus.read(hl);
    const a = this.a;
    this.bus.write(hl, ((v << 4) | (a & 0x0f)) & 0xff);
    this.a = (a & 0xf0) | (v >> 4);
    this.f = (this.f & C) | SZ53[this.a] | PAR[this.a];
  }
  rrd() {
    const hl = this.hl();
    const v = this.bus.read(hl);
    const a = this.a;
    this.bus.write(hl, ((a << 4) | (v >> 4)) & 0xff);
    this.a = (a & 0xf0) | (v & 0x0f);
    this.f = (this.f & C) | SZ53[this.a] | PAR[this.a];
  }
  blockLD(inc, repeat) {
    const v = this.bus.read(this.hl());
    this.bus.write(this.de(), v);
    this.setDE(this.de() + inc);
    this.setHL(this.hl() + inc);
    const bc = (this.bc() - 1) & 0xffff;
    this.setBC(bc);
    const sum = v + this.a;
    this.f = (this.f & (S | Z | C)) | (bc !== 0 ? P : 0)
      | ((sum & 0x08) ? X : 0) | ((sum & 0x02) ? Y : 0);
    this.ts += 16;
    if (repeat && bc !== 0) {
      this.pc = (this.pc - 2) & 0xffff;
      this.ts += 5;
    }
  }
  blockCP(inc, repeat) {
    const v = this.bus.read(this.hl());
    const a = this.a;
    const res = (a - v) & 0xff;
    const h = ((a & 0x0f) < (v & 0x0f)) ? H : 0;
    this.setHL(this.hl() + inc);
    const bc = (this.bc() - 1) & 0xffff;
    this.setBC(bc);
    const sum = (res - (h ? 1 : 0)) & 0xff;
    this.f = (this.f & C) | (res === 0 ? Z : 0) | (res & S)
      | ((sum & 0x08) ? X : 0) | ((sum & 0x02) ? Y : 0)
      | h | N | (bc !== 0 ? P : 0);
    this.ts += 16;
    // CPI and CPD run once. CPIR and CPDR repeat while BC is left *and* the
    // byte was not the one looked for: a match ends the search, which is the
    // whole point of them, so repeating on BC alone scans the block over and
    // over instead of finding anything.
    if (repeat && bc !== 0 && res !== 0) {
      this.pc = (this.pc - 2) & 0xffff;
      this.ts += 5;
    }
  }
  blockIO(inbound, inc, repeat) {
    if (inbound) {
      const v = this.bus.readPort(this.bc());
      this.bus.write(this.hl(), v);
      const b = (this.b - 1) & 0xff;
      this.b = b;
      this.f = SZ53[b] | (b === 0 ? Z : 0) | N;
    } else {
      const v = this.bus.read(this.hl());
      this.bus.writePort(this.bc(), v);
      const b = (this.b - 1) & 0xff;
      this.b = b;
      this.f = SZ53[b] | (b === 0 ? Z : 0) | N;
    }
    this.setHL(this.hl() + inc);
    this.ts += 16;
    if (repeat && this.b !== 0) {
      this.pc = (this.pc - 2) & 0xffff;
      this.ts += 5;
    }
  }

  execED() {
    const op = this.fetchOpcode();
    switch (op) {
      // IN r,(C)
      case 0x40: case 0x48: case 0x50: case 0x58:
      case 0x60: case 0x68: case 0x70: case 0x78: {
        const v = this.bus.readPort(this.bc());
        this.f = (this.f & C) | SZ53[v] | PAR[v];
        const i = (op >> 3) & 7;
        if (i !== 6) this.setReg(i, v, 0, 0);
        this.ts += 12;
        return;
      }
      // OUT (C),r
      case 0x41: case 0x49: case 0x51: case 0x59:
      case 0x61: case 0x69: case 0x71: case 0x79: {
        const i = (op >> 3) & 7;
        const v = i === 6 ? 0 : this.getReg(i, 0, 0);
        this.bus.writePort(this.bc(), v);
        this.ts += 12;
        return;
      }
      // SBC HL,rr
      case 0x42: case 0x52: case 0x62: case 0x72: {
        const p = (op >> 4) & 3;
        this.sbcHL(p === 0 ? this.bc() : p === 1 ? this.de() : p === 2 ? this.hl() : this.sp);
        this.ts += 15;
        return;
      }
      // ADC HL,rr
      case 0x4a: case 0x5a: case 0x6a: case 0x7a: {
        const p = (op >> 4) & 3;
        this.adcHL(p === 0 ? this.bc() : p === 1 ? this.de() : p === 2 ? this.hl() : this.sp);
        this.ts += 15;
        return;
      }
      // LD (nn),rr
      case 0x43: case 0x53: case 0x63: case 0x73: {
        const a = this.fetch16();
        const p = (op >> 4) & 3;
        const v = p === 0 ? this.bc() : p === 1 ? this.de() : p === 2 ? this.hl() : this.sp;
        this.bus.write(a, v & 0xff);
        this.bus.write((a + 1) & 0xffff, (v >> 8) & 0xff);
        this.ts += 20;
        return;
      }
      // LD rr,(nn)
      case 0x4b: case 0x5b: case 0x6b: case 0x7b: {
        const a = this.fetch16();
        const v = this.bus.read(a) | (this.bus.read((a + 1) & 0xffff) << 8);
        const p = (op >> 4) & 3;
        if (p === 0) this.setBC(v);
        else if (p === 1) this.setDE(v);
        else if (p === 2) this.setHL(v);
        else this.sp = v;
        this.ts += 20;
        return;
      }
      // NEG
      case 0x44: case 0x4c: case 0x54: case 0x5c:
      case 0x64: case 0x6c: case 0x74: case 0x7c: {
        this.a = this.sub8(0, this.a);
        this.ts += 8;
        return;
      }
      // RETN / RETI
      case 0x45: case 0x4d: case 0x55: case 0x5d:
      case 0x65: case 0x6d: case 0x75: case 0x7d: {
        this.iff1 = this.iff2;
        this.pc = this.pop();
        this.ts += 14;
        return;
      }
      case 0x46: case 0x4e: case 0x66: case 0x6e: this.im = 0; this.ts += 8; return;
      case 0x56: case 0x76: this.im = 1; this.ts += 8; return;
      case 0x5e: case 0x7e: this.im = 2; this.ts += 8; return;
      case 0x47: this.i = this.a; this.ts += 9; return;
      case 0x4f: this.r = this.a; this.ts += 9; return;
      case 0x57:
        this.a = this.i;
        this.f = (this.f & C) | SZ53[this.a] | (this.iff2 ? P : 0);
        this.ts += 9;
        return;
      case 0x5f:
        this.a = this.r;
        this.f = (this.f & C) | SZ53[this.a] | (this.iff2 ? P : 0);
        this.ts += 9;
        return;
      case 0x67: this.rrd(); this.ts += 18; return;
      case 0x6f: this.rld(); this.ts += 18; return;

      case 0xa0: this.blockLD(1, false); return;  // LDI
      case 0xa1: this.blockCP(1, false); return;  // CPI
      case 0xa2: this.blockIO(true, 1, false); return;  // INI
      case 0xa3: this.blockIO(false, 1, false); return; // OUTI
      case 0xa8: this.blockLD(-1, false); return;  // LDD
      case 0xa9: this.blockCP(-1, false); return;  // CPD
      case 0xaa: this.blockIO(true, -1, false); return; // IND
      case 0xab: this.blockIO(false, -1, false); return; // OUTD
      case 0xb0: this.blockLD(1, true); return;   // LDIR
      case 0xb1: this.blockCP(1, true); return;   // CPIR
      case 0xb2: this.blockIO(true, 1, true); return;  // INIR
      case 0xb3: this.blockIO(false, 1, true); return; // OTIR
      case 0xb8: this.blockLD(-1, true); return;  // LDDR
      case 0xb9: this.blockCP(-1, true); return;  // CPDR
      case 0xba: this.blockIO(true, -1, true); return; // INDR
      case 0xbb: this.blockIO(false, -1, true); return; // OTDR

      default: this.ts += 8; return;
    }
  }
}
