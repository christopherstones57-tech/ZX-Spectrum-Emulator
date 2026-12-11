// Snapshot loading: .sna (48K and 128K) and .z80 (v1, v2, v3).
// Snapshots jump straight into a running program, unlike tapes.

function le16(b, o) {
  return (b[o] | (b[o + 1] << 8)) & 0xffff;
}

function rleDecompress(src, out) {
  let i = 0, o = 0;
  while (i < src.length && o < out.length) {
    if (src[i] === 0xed && i + 1 < src.length && src[i + 1] === 0xed) {
      if (i + 3 >= src.length) break;
      const count = src[i + 2];
      const value = src[i + 3];
      for (let n = 0; n < count && o < out.length; n++) out[o++] = value;
      i += 4;
    } else {
      out[o++] = src[i++];
    }
  }
  return { consumed: i, written: o };
}

// Copy a 48K image into the machine's RAM at the usual 0x4000-0xFFFF map.
function copy48(machine, mem, pagedBank) {
  if (machine.is128) {
    machine.ramPages[5].set(mem.subarray(0, 16384));
    machine.ramPages[2].set(mem.subarray(16384, 32768));
    machine.ramPages[pagedBank & 7].set(mem.subarray(32768, 49152));
  } else {
    machine.ram.set(mem.subarray(0, 49152));
  }
}

export function loadSNA(machine, bytes) {
  if (bytes.length < 27 + 49152) throw new Error('This .sna file is too short.');
  const h = bytes;
  const z = machine.z80;

  let pagedBank = 0;
  let pc = 0;
  let hasPaging = false;
  let border = h[26] & 7;

  if (bytes.length >= 27 + 49152 + 4 + 5 * 16384) {
    const base = 27 + 49152;
    pc = le16(bytes, base);
    const paging = bytes[base + 2];
    pagedBank = paging & 7;
    hasPaging = true;
    if (!machine.is128) {
      machine.is128 = true;
      machine.updatePages();
    }
    machine.forcePage(paging & 0x3f);
  }

  const mem = bytes.subarray(27, 27 + 49152);
  copy48(machine, mem, pagedBank);
  // A 48K snapshot on a 128K machine boots from the 48 BASIC ROM.
  if (!hasPaging && machine.is128) machine.forcePage(0x10);

  if (hasPaging) {
    let pos = 27 + 49152 + 4;
    const leftover = (pagedBank === 0) ? 1 : (pagedBank === 1 ? 0 : 1);
    const banks = [3, 4, 6, 7, leftover];
    if (machine.is128) {
      for (const bank of banks) {
        if (pos + 16384 > bytes.length) break;
        if (bank !== pagedBank) {
          machine.ramPages[bank].set(bytes.subarray(pos, pos + 16384));
        }
        pos += 16384;
      }
    }
  }

  machine.updatePages();

  z.i = h[0];
  z.h_ = h[1]; z.l_ = h[2];
  z.d_ = h[3]; z.e_ = h[4];
  z.b_ = h[5]; z.c_ = h[6];
  z.f_ = h[7]; z.a_ = h[8];
  z.h = h[9]; z.l = h[10];
  z.d = h[11]; z.e = h[12];
  z.b = h[13]; z.c = h[14];
  z.iy = le16(h, 15);
  z.ix = le16(h, 17);
  z.iff2 = (h[19] & 0x04) ? 1 : 0;
  z.iff1 = z.iff2;
  z.r = h[20];
  z.f = h[21];
  z.a = h[22];
  const sp = le16(h, 23);
  z.im = h[25] & 3;
  machine.border = border;
  machine.bCount = 0;
  machine.recordBorder(border);

  if (hasPaging) {
    z.sp = sp;
    z.pc = pc;
  } else {
    // The PC was pushed on the stack by the snapshot.
    const pcAddr = (sp - 0x4000) & 0xffff;
    z.pc = mem[pcAddr] | (mem[pcAddr + 1] << 8);
    z.sp = (sp + 2) & 0xffff;
  }

  z.intRequested = false;
  z.eiDelay = 0;
  z.halted = false;
  return true;
}

export function loadZ80(machine, bytes) {
  if (bytes.length < 30) throw new Error('This .z80 file is too short.');
  const h = bytes;
  const z = machine.z80;

  z.a = h[0]; z.f = h[1];
  z.c = h[2]; z.b = h[3];
  z.l = h[4]; z.h = h[5];
  let pc = le16(h, 6);
  let sp = le16(h, 8);
  z.i = h[10];
  z.r = h[11];
  const flags1 = h[12];
  z.e = h[13]; z.d = h[14];
  z.c_ = h[15]; z.b_ = h[16];
  z.e_ = h[17]; z.d_ = h[18];
  z.l_ = h[19]; z.h_ = h[20];
  z.a_ = h[21]; z.f_ = h[22];
  z.iy = le16(h, 23);
  z.ix = le16(h, 25);
  z.iff1 = h[27] ? 1 : 0;
  z.iff2 = h[28] ? 1 : 0;
  z.im = h[29] & 3;

  const border = (flags1 >> 1) & 7;
  const compressed = (flags1 & 0x20) !== 0;

  let dataPos = 30;
  let is128 = false;
  let pagedBank = 0;
  let pagingByte = 0;
  let hwMode = 0;

  if (pc === 0) {
    // Extended header (v2 / v3).
    if (bytes.length < 32) throw new Error('This .z80 file is truncated.');
    const extLen = le16(h, 30);
    if (bytes.length < 32 + extLen) throw new Error('This .z80 file is truncated.');
    pc = le16(h, 32);
    hwMode = h[34];
    is128 = hwMode !== 0;
    pagingByte = h[35];
    pagedBank = h[35] & 7;
    dataPos = 32 + extLen;
  } else {
    // A v1 file is always a 48K snapshot, which runs from the 48 BASIC ROM.
    is128 = false;
    pagingByte = 0x10;
  }

  if (is128 !== machine.is128) {
    machine.is128 = is128;
    machine.updatePages();
  }

  const mem = new Uint8Array(49152);
  if (compressed) {
    const res = rleDecompress(bytes.subarray(dataPos), mem);
    if (res.written < 49152) throw new Error('The compressed .z80 memory block is incomplete.');
    dataPos += res.consumed;
  } else {
    if (bytes.length < dataPos + 49152) throw new Error('This .z80 file is truncated.');
    mem.set(bytes.subarray(dataPos, dataPos + 49152));
    dataPos += 49152;
  }

  copy48(machine, mem, pagedBank);
  machine.updatePages();
  if (is128) machine.forcePage(pagingByte & 0x3f);

  if (is128 && bytes.length >= dataPos + 5 * 16384) {
    const leftover = (pagedBank === 0) ? 1 : (pagedBank === 1 ? 0 : 1);
    const banks = [3, 4, 6, 7, leftover];
    let pos = dataPos;
    for (const bank of banks) {
      if (pos + 16384 > bytes.length) break;
      if (bank !== pagedBank) machine.ramPages[bank].set(bytes.subarray(pos, pos + 16384));
      pos += 16384;
    }
  }

  z.pc = pc & 0xffff;
  z.sp = sp & 0xffff;
  z.intRequested = false;
  z.eiDelay = 0;
  z.halted = false;
  machine.border = border;
  machine.bCount = 0;
  machine.recordBorder(border);
  return true;
}
