// A small two-pass Z80 assembler, enough for the exported game engine.
// Supported: labels, org, equ, db, dw, ds and the instruction subset the engine uses.
const R8 = { b: 0, c: 1, d: 2, e: 3, h: 4, l: 5, a: 7 };
const R16 = { bc: 0, de: 1, hl: 2, sp: 3 };
const CC = { nz: 0, z: 1, nc: 2, c: 3, po: 4, pe: 5, p: 6, m: 7 };
const CB_OPS = { rlc: 0x00, rrc: 0x08, rl: 0x10, rr: 0x18, sla: 0x20, sra: 0x28, sll: 0x30, srl: 0x38 };

export function assemble(source) {
  const errors = [];
  const labels = {};
  const statements = [];

  source.split(/\r?\n/).forEach((raw, index) => {
    const st = parseLine(raw, index + 1);
    if (st) statements.push(st);
  });

  // Pass 1: label addresses and statement sizes.
  let pc = 0;
  let org = null;
  for (const st of statements) {
    if (st.mnem === 'org') {
      const value = evaluate(st.ops[0] || '0', labels, errors, st.line, true);
      if (org == null) { org = value; pc = value; } else if (value < pc) {
        errors.push('line ' + st.line + ': org goes backwards');
      } else {
        pc = value;
      }
      continue;
    }
    if (st.mnem === 'equ') {
      labels[st.label] = evaluate(st.ops.join(','), labels, errors, st.line, true);
      continue;
    }
    if (st.label) {
      if (labels[st.label] != null) errors.push('line ' + st.line + ': duplicate label ' + st.label);
      else labels[st.label] = pc;
    }
    if (!st.mnem) continue;
    const bytes = encodeStatement(st, labels, pc, [], true);
    pc += bytes.length;
  }

  if (org == null) {
    errors.push('the source has no org directive');
    org = 0;
  }

  // Pass 2: emit bytes.
  const out = [];
  pc = org;
  for (const st of statements) {
    if (st.mnem === 'org') {
      const value = evaluate(st.ops[0] || '0', labels, errors, st.line, false);
      while (out.length + org < value) out.push(0);
      pc = value;
      continue;
    }
    if (st.mnem === 'equ') continue;
    if (!st.mnem) continue;
    const bytes = encodeStatement(st, labels, pc, errors, false);
    for (const byte of bytes) out.push(byte & 0xff);
    pc += bytes.length;
  }

  return {
    org,
    bytes: Uint8Array.from(out),
    labels,
    errors,
    end: org + out.length,
    size: out.length,
  };
}

/* ------------------------------------------------------------------ parsing */

function parseLine(raw, line) {
  let text = raw;
  const semi = text.indexOf(';');
  if (semi >= 0) text = text.slice(0, semi);
  text = text.trim();
  if (!text) return null;

  let label = null;
  const m = text.match(/^([A-Za-z_.][\w.]*)\s*:\s*(.*)$/);
  if (m) {
    label = m[1];
    text = m[2].trim();
  }
  if (!text) return { label, mnem: null, ops: [], line };

  const tokens = text.split(/\s+/);
  if (tokens.length >= 2 && tokens[1].toLowerCase() === 'equ') {
    return { label: label || tokens[0], mnem: 'equ', ops: [tokens.slice(2).join(' ')], line };
  }
  if (label && tokens[0].toLowerCase() === 'equ') {
    return { label, mnem: 'equ', ops: [tokens.slice(1).join(' ')], line };
  }
  const mnem = tokens[0].toLowerCase();
  const rest = text.slice(tokens[0].length).trim();
  return { label, mnem, ops: splitOps(rest), line };
}

function splitOps(text) {
  if (!text) return [];
  const out = [];
  let depth = 0;
  let cur = '';
  for (const ch of text) {
    if (ch === '(') depth++;
    if (ch === ')') depth--;
    if (ch === ',' && depth === 0) {
      out.push(cur.trim());
      cur = '';
    } else {
      cur += ch;
    }
  }
  if (cur.trim()) out.push(cur.trim());
  return out;
}

/* -------------------------------------------------------------- expressions */

function tokenizeExpr(src) {
  const tokens = [];
  let i = 0;
  while (i < src.length) {
    const ch = src[i];
    if (/\s/.test(ch)) { i++; continue; }
    if (ch === '$') {
      let j = i + 1;
      let hex = '';
      while (j < src.length && /[0-9a-fA-F]/.test(src[j])) hex += src[j++];
      tokens.push({ t: 'num', v: parseInt(hex || '0', 16) });
      i = j;
      continue;
    }
    if (ch === '%') {
      let j = i + 1;
      let bin = '';
      while (j < src.length && /[01]/.test(src[j])) bin += src[j++];
      tokens.push({ t: 'num', v: parseInt(bin || '0', 2) });
      i = j;
      continue;
    }
    if (/[0-9]/.test(ch)) {
      let j = i;
      let num = '';
      while (j < src.length && /[0-9a-fA-FxX]/.test(src[j])) num += src[j++];
      let value;
      if (/^0[xX]/.test(num)) value = parseInt(num.slice(2), 16);
      else if (/[a-fA-F]/.test(num) && !/^[0-9]+$/.test(num)) value = parseInt(num, 16);
      else value = parseInt(num, 10);
      tokens.push({ t: 'num', v: Number.isNaN(value) ? 0 : value });
      i = j;
      continue;
    }
    if (/[A-Za-z_.]/.test(ch)) {
      let j = i;
      let name = '';
      while (j < src.length && /[\w.$]/.test(src[j])) name += src[j++];
      tokens.push({ t: 'sym', v: name });
      i = j;
      continue;
    }
    if (ch === '<' && src[i + 1] === '<') { tokens.push({ t: 'op', v: '<<' }); i += 2; continue; }
    if (ch === '>' && src[i + 1] === '>') { tokens.push({ t: 'op', v: '>>' }); i += 2; continue; }
    tokens.push({ t: 'op', v: ch });
    i++;
  }
  return tokens;
}

function evaluate(text, labels, errors, line, lenient) {
  const tokens = tokenizeExpr(String(text || '0'));
  let pos = 0;

  function peek() { return tokens[pos]; }
  function next() { return tokens[pos++]; }

  function primary() {
    const tok = next();
    if (!tok) return 0;
    if (tok.t === 'num') return tok.v;
    if (tok.t === 'sym') {
      if (Object.prototype.hasOwnProperty.call(labels, tok.v)) return labels[tok.v];
      if (!lenient) errors.push('line ' + line + ': unknown symbol ' + tok.v);
      return 0;
    }
    if (tok.v === '(') {
      const v = expr();
      if (peek() && peek().v === ')') next();
      return v;
    }
    if (tok.v === '-') return -primary();
    if (tok.v === '+') return primary();
    return 0;
  }

  function term() {
    let v = primary();
    while (peek() && ['*', '/', '&', '<<', '>>'].includes(peek().v)) {
      const op = next().v;
      const rhs = primary();
      if (op === '*') v = v * rhs;
      else if (op === '/') v = rhs === 0 ? 0 : Math.floor(v / rhs);
      else if (op === '&') v = v & rhs;
      else if (op === '<<') v = v << rhs;
      else if (op === '>>') v = v >> rhs;
    }
    return v;
  }

  function expr() {
    let v = term();
    while (peek() && ['+', '-', '|', '^'].includes(peek().v)) {
      const op = next().v;
      const rhs = term();
      if (op === '+') v = v + rhs;
      else if (op === '-') v = v - rhs;
      else if (op === '|') v = v | rhs;
      else if (op === '^') v = v ^ rhs;
    }
    return v;
  }

  const result = expr();
  return result;
}

/* ---------------------------------------------------------------- encoding */

function encodeStatement(st, labels, pc, errors, lenient) {
  const mnem = st.mnem;
  const ops = st.ops;
  const val = (i) => evaluate(ops[i] || '0', labels, errors, st.line, lenient);
  // Address operands arrive wrapped in brackets; the expression parser handles them,
  // but strip them here so "ld a,(CELLPTR+1)" and "ld a,CELLPTR+1" read the same.
  const valAddr = (i) => {
    const text = String(ops[i] || '0').trim().replace(/^\((.*)\)$/, '$1');
    return evaluate(text, labels, errors, st.line, lenient);
  };

  const reg = (i) => R8[ops[i] == null ? '' : ops[i].toLowerCase()];

  try {
    if (mnem === 'db' || mnem === 'defb' || mnem === 'byte') {
      const out = [];
      for (let i = 0; i < ops.length; i++) out.push(val(i) & 0xff);
      return out;
    }
    if (mnem === 'dw' || mnem === 'defw' || mnem === 'word') {
      const out = [];
      for (let i = 0; i < ops.length; i++) {
        const v = val(i) & 0xffff;
        out.push(v & 0xff, (v >> 8) & 0xff);
      }
      return out;
    }
    if (mnem === 'ds' || mnem === 'defs') {
      const count = val(0);
      const fill = ops.length > 1 ? val(1) : 0;
      if (count < 0 || count > 65535) throw new Error('ds size out of range');
      return new Array(count).fill(fill & 0xff);
    }

    if (mnem === 'nop') return [0x00];
    if (mnem === 'halt') return [0x76];
    if (mnem === 'di') return [0xf3];
    if (mnem === 'ei') return [0xfb];
    if (mnem === 'scf') return [0x37];
    if (mnem === 'ccf') return [0x3f];
    if (mnem === 'cpl') return [0x2f];
    if (mnem === 'daa') return [0x27];
    if (mnem === 'rlca') return [0x07];
    if (mnem === 'rrca') return [0x0f];
    if (mnem === 'rla') return [0x17];
    if (mnem === 'rra') return [0x1f];
    if (mnem === 'neg') return [0xed, 0x44];
    if (mnem === 'reti') return [0xed, 0x4d];
    if (mnem === 'retn') return [0xed, 0x45];
    if (mnem === 'ldir') return [0xed, 0xb0];
    if (mnem === 'lddr') return [0xed, 0xb8];
    if (mnem === 'ldi') return [0xed, 0xa0];
    if (mnem === 'ldd') return [0xed, 0xa8];
    if (mnem === 'im') return [0xed, 0x46 | (val(0) << 3)];
    if (mnem === 'exx') return [0xd9];

    if (mnem === 'ex') {
      const a = ops.join(',').replace(/\s+/g, '').toLowerCase();
      if (a === 'de,hl') return [0xeb];
      if (a === 'af,af\'') return [0x08];
      if (a === '(sp),hl') return [0xe3];
      throw new Error('unsupported ex ' + a);
    }

    if (mnem === 'push' || mnem === 'pop') {
      const o = ops[0].toLowerCase();
      const isPush = mnem === 'push';
      const base = isPush ? 0xc5 : 0xc1;
      if (o === 'af') return [isPush ? 0xf5 : 0xf1];
      if (o === 'ix') return [0xdd, isPush ? 0xe5 : 0xe1];
      if (o === 'iy') return [0xfd, isPush ? 0xe5 : 0xe1];
      if (R16[o] == null) throw new Error('bad push/pop register ' + o);
      return [base | (R16[o] << 4)];
    }

    if (mnem === 'ret') {
      if (!ops.length) return [0xc9];
      if (CC[ops[0].toLowerCase()] != null) return [0xc0 | (CC[ops[0].toLowerCase()] << 3)];
      throw new Error('bad ret condition');
    }

    if (mnem === 'rst') {
      const v = val(0);
      if (v % 8 !== 0) throw new Error('rst needs a multiple of 8');
      return [0xc7 | v];
    }

    if (mnem === 'jp') {
      if (ops.length === 2) {
        const cond = CC[ops[0].toLowerCase()];
        if (cond == null) throw new Error('bad jp condition');
        const target = val(1) & 0xffff;
        return [0xc2 | (cond << 3), target & 0xff, target >> 8];
      }
      if (ops[0].replace(/\s+/g, '').toLowerCase() === '(hl)') return [0xe9];
      const target = val(0) & 0xffff;
      return [0xc3, target & 0xff, target >> 8];
    }

    if (mnem === 'jr') {
      if (ops.length === 2) {
        const cond = CC[ops[0].toLowerCase()];
        if (cond == null || cond > 3) throw new Error('jr only supports nz, z, nc, c');
        const off = relative(val(1), pc, st.line, lenient);
        return [0x20 | (cond << 3), off & 0xff];
      }
      const off = relative(val(0), pc, st.line, lenient);
      return [0x18, off & 0xff];
    }

    if (mnem === 'djnz') return [0x10, relative(val(0), pc, st.line, lenient) & 0xff];

    if (mnem === 'call') {
      if (ops.length === 2) {
        const cond = CC[ops[0].toLowerCase()];
        if (cond == null) throw new Error('bad call condition');
        const target = val(1) & 0xffff;
        return [0xc4 | (cond << 3), target & 0xff, target >> 8];
      }
      const target = val(0) & 0xffff;
      return [0xcd, target & 0xff, target >> 8];
    }

    if (mnem === 'inc' || mnem === 'dec') {
      const o = ops[0].toLowerCase();
      const isInc = mnem === 'inc';
      const index = parseIndex(o);
      if (index) {
        const [prefix, disp] = index;
        return [prefix, isInc ? 0x34 : 0x35, disp & 0xff];
      }
      if (o === '(hl)') return [isInc ? 0x34 : 0x35];
      if (R8[o] != null) return [(isInc ? 0x04 : 0x05) | (R8[o] << 3)];
      if (R16[o] != null) return [(isInc ? 0x03 : 0x0b) | (R16[o] << 4)];
      if (o === 'ix') return [0xdd, 0x23];
      if (o === 'iy') return [0xfd, 0x23];
      throw new Error('bad inc/dec operand ' + o);
    }

    if (mnem === 'add' || mnem === 'adc' || mnem === 'sbc') {
      const first = (ops[0] || '').toLowerCase();
      const second = (ops[1] || '').toLowerCase();
      if (ops.length === 1 && R16[first] != null) {
        // add hl,bc style with the pair first
        if (mnem === 'add' && first === 'hl') throw new Error('add hl needs a register pair');
      }
      if (mnem === 'add' && first === 'hl' && R16[second] != null) return [0x09 | (R16[second] << 4)];
      if (mnem === 'add' && first === 'ix' && R16[second] != null) return [0xdd, 0x09 | (R16[second] << 4)];
      if (mnem === 'add' && first === 'iy' && R16[second] != null) return [0xfd, 0x09 | (R16[second] << 4)];
      if (mnem === 'add' && R16[first] != null && ops.length === 1) return [0x09 | (R16[first] << 4)];
      if ((mnem === 'adc' || mnem === 'sbc') && first === 'hl' && R16[second] != null) {
        return [0xed, (mnem === 'adc' ? 0x4a : 0x42) | (R16[second] << 4)];
      }
      // 8-bit arithmetic: add a,x / adc a,x / sbc a,x
      const n = first === 'a' && ops.length > 1 ? 1 : 0;
      const operand = (ops[n] || '').toLowerCase();
      const base = mnem === 'add' ? 0x80 : mnem === 'adc' ? 0x88 : 0x98;
      const imm = mnem === 'add' ? 0xc6 : mnem === 'adc' ? 0xce : 0xde;
      const index = parseIndex(operand);
      if (index) return [index[0], base + 6, index[1] & 0xff];
      const code = R8[operand];
      if (code != null) return [base | code];
      if (operand === '(hl)') return [base | 6];
      return [imm, val(n) & 0xff];
    }

    if (mnem === 'sub' || mnem === 'and' || mnem === 'or' || mnem === 'xor' || mnem === 'cp') {
      const first = (ops[0] || '').toLowerCase();
      const n = first === 'a' && ops.length > 1 ? 1 : 0;
      const operand = (ops[n] || '').toLowerCase();
      const base = { sub: 0x90, and: 0xa0, or: 0xb0, xor: 0xa8, cp: 0xb8 }[mnem];
      const imm = { sub: 0xd6, and: 0xe6, or: 0xf6, xor: 0xee, cp: 0xfe }[mnem];
      const index = parseIndex(operand);
      if (index) {
        const [prefix, disp] = index;
        return [prefix, base + 6, disp & 0xff];
      }
      const code = R8[operand];
      if (code != null) return [base | code];
      if (operand === '(hl)') return [base | 6];
      return [imm, val(n) & 0xff];
    }

    if (['rlc', 'rrc', 'rl', 'rr', 'sla', 'sra', 'srl', 'sll'].includes(mnem)) {
      const operand = (ops[0] || '').toLowerCase();
      const base = CB_OPS[mnem];
      if (operand === '(hl)') return [0xcb, base | 6];
      const code = R8[operand];
      if (code == null) throw new Error('bad ' + mnem + ' operand');
      return [0xcb, base | code];
    }

    if (mnem === 'bit' || mnem === 'set' || mnem === 'res') {
      const bit = val(0);
      const operand = (ops[1] || '').toLowerCase();
      const base = mnem === 'bit' ? 0x40 : mnem === 'set' ? 0xc0 : 0x80;
      if (operand === '(hl)') return [0xcb, base | (bit << 3) | 6];
      const code = R8[operand];
      if (code == null) throw new Error('bad ' + mnem + ' operand');
      return [0xcb, base | (bit << 3) | code];
    }

    if (mnem === 'out') {
      const first = (ops[0] || '').toLowerCase().replace(/\s+/g, '');
      if (first === '(c)') {
        // OUT (C),r: 0x41 for B, one more for each register after it.
        const second = (ops[1] || '').toLowerCase();
        if (second === '0') return [0xed, 0x41];
        const reg = R8[second];
        if (reg != null) return [0xed, 0x41 | (reg << 3)];
      }
      return [0xd3, val(0) & 0xff];
    }
    if (mnem === 'in') {
      const dest = (ops[0] || '').toLowerCase();
      const src = (ops[1] || '').toLowerCase().replace(/\s+/g, '');
      if (dest === 'a' && src === '(c)') return [0xed, 0x78];
      if (dest === 'a') return [0xdb, val(1) & 0xff];
      throw new Error('unsupported in ' + ops.join(','));
    }

    if (mnem === 'ld') return encodeLd(ops, val, valAddr, st, lenient);

    throw new Error('unsupported instruction ' + mnem);
  } catch (err) {
    errors.push('line ' + st.line + ': ' + (err && err.message ? err.message : String(err)));
    if (mnem === 'db' || mnem === 'dw' || mnem === 'ds') return [];
    return new Array(guessSize(st)).fill(0);
  }
}

function guessSize(st) {
  const m = st.mnem;
  if (m === 'ld') return 3;
  if (m === 'call' || m === 'jp') return 3;
  return 2;
}

function relative(target, pc, line, lenient) {
  const off = target - (pc + 2);
  if (lenient) return 0;
  if (off < -128 || off > 127) throw new Error('relative jump out of range (' + off + ')');
  return off;
}

function parseIndex(text) {
  const t = String(text).replace(/\s+/g, '');
  let m = t.match(/^\((ix|iy)([+-].*)?\)$/);
  if (!m) return null;
  const prefix = m[1] === 'ix' ? 0xdd : 0xfd;
  const disp = m[2] ? Number(m[2]) : 0;
  return [prefix, disp, m[1]];
}

function encodeLd(ops, val, valAddr, st, lenient) {
  const a = (ops[0] || '').toLowerCase().replace(/\s+/g, '');
  const b = (ops[1] || '').toLowerCase().replace(/\s+/g, '');
  if (!ops.length || ops.length > 2) throw new Error('ld takes one or two operands');

  // ld rp,nn
  if (R16[a] != null && !b.startsWith('(') && b !== 'hl' && R8[b] == null) {
    const target = val(1) & 0xffff;
    return [0x01 | (R16[a] << 4), target & 0xff, target >> 8];
  }

  // ld (nn),a and ld a,(nn) and 16-bit memory forms
  if (a.startsWith('(') && a.endsWith(')') && !a.startsWith('(i')) {
    const inner = a.slice(1, -1);
    if (inner === 'bc') return [0x02];
    if (inner === 'de') return [0x12];
    if (inner === 'hl') {
      const code = R8[b];
      if (code != null) return [0x70 | code];
      return [0x36, val(1) & 0xff];
    }
    if (R16[b] != null) {
      const addr = valAddr(0);
      const code = { bc: [0xed, 0x43], de: [0xed, 0x53], hl: [0x22] }[b];
      if (!code) throw new Error('bad 16-bit store');
      return code.concat([addr & 0xff, (addr >> 8) & 0xff]);
    }
    const addr = valAddr(0);
    if (b !== 'a') throw new Error('only ld (nn),a is supported');
    return [0x32, addr & 0xff, (addr >> 8) & 0xff];
  }

  if (b.startsWith('(') && b.endsWith(')') && !b.startsWith('(i')) {
    const inner = b.slice(1, -1);
    if (inner === 'bc') return [0x0a];
    if (inner === 'de') return [0x1a];
    if (inner === 'hl') {
      const code = R8[a];
      if (code == null) throw new Error('bad ld r,(hl)');
      return [0x46 | (code << 3)];
    }
    if (R16[a] != null) {
      const addr = valAddr(1);
      const code = { bc: [0xed, 0x4b], de: [0xed, 0x5b], hl: [0x2a], sp: [0xed, 0x7b] }[a];
      if (!code) throw new Error('bad load');
      return code.concat([addr & 0xff, (addr >> 8) & 0xff]);
    }
    const addr = valAddr(1);
    if (a !== 'a') throw new Error('only ld a,(nn) loads a byte from memory; load it through A');
    return [0x3a, addr & 0xff, (addr >> 8) & 0xff];
  }

  // ix/iy forms
  const destIndex = parseIndex(a);
  const srcIndex = parseIndex(b);
  if (destIndex) {
    const [prefix, disp] = destIndex;
    const code = R8[b];
    if (code != null) return [prefix, 0x70 | code, disp & 0xff];
    if (b === '') throw new Error('bad ld');
    return [prefix, 0x36, disp & 0xff, val(1) & 0xff];
  }
  if (srcIndex) {
    const [prefix, disp] = srcIndex;
    const code = R8[a];
    if (code == null) throw new Error('bad ld r,(ix+d)');
    return [prefix, 0x46 | (code << 3), disp & 0xff];
  }

  if (a === 'ix' || a === 'iy') {
    const prefix = a === 'ix' ? 0xdd : 0xfd;
    return [prefix, 0x21, val(1) & 0xff, (val(1) >> 8) & 0xff];
  }

  if (a === 'sp' && b === 'hl') return [0xf9];
  if (a === 'i' && b === 'a') return [0xed, 0x47];
  if (a === 'a' && b === 'i') return [0xed, 0x57];
  if (a === 'r' && b === 'a') return [0xed, 0x4f];
  if (a === 'a' && b === 'r') return [0xed, 0x5f];

  // ld r,r' / ld r,(hl) / ld r,n
  const dest = R8[a];
  if (dest == null && a !== '(hl)') throw new Error('bad ld destination ' + a);
  if (a === '(hl)') {
    if (b === '') throw new Error('bad ld');
    const code = R8[b];
    if (code != null) return [0x70 | code];
    return [0x36, val(1) & 0xff];
  }
  if (b === '(hl)') return [0x46 | (dest << 3)];
  const src = R8[b];
  if (src != null) return [0x40 | (dest << 3) | src];
  return [0x06 | (dest << 3), val(1) & 0xff];
}

export const Z80_INFO = { R8, R16, CC };
