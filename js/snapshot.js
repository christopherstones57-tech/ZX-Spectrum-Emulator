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

// Where the 16 KB page a .z80 block holds goes. A .z80 numbers the pages as the
// machine that saved them did: a 48K saves its three as 8 (0x4000), 4 (0x8000)
// and 5 (0xC000), and a 128K saves its banks as 3 to 10. A page that holds a
// ROM — the 48K's own, an Interface 1's, a Multiface's — has no RAM to go to:
// the machine keeps the ROM that was imported, since that is what a ROM is for.
function z80Page(machine, page) {
  if (machine.is128) {
    if (page < 3 || page > 10) return null;
    return machine.ramPages[page - 3];
  }
  if (page === 8) return machine.ramPages[0];
  if (page === 4) return machine.ramPages[1];
  if (page === 5) return machine.ramPages[2];
  return null;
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
    // The 48K map holds the banks that are paged at 0x4000, 0x8000 and 0xC000 —
    // bank 5, bank 2 and the bank the paging byte names — and every bank the map
    // does not hold follows it, in the order the format keeps them: from bank 0
    // upwards. The paged bank may be 2 or 5 itself, and then the map holds a copy
    // of that bank and the file carries six blocks rather than five.
    let pos = 27 + 49152 + 4;
    const banks = [];
    for (let bank = 0; bank < 8; bank++) {
      if (bank === 5 || bank === 2 || bank === pagedBank) continue;
      banks.push(bank);
    }
    for (const bank of banks) {
      if (pos + 16384 > bytes.length) break;
      machine.ramPages[bank].set(bytes.subarray(pos, pos + 16384));
      pos += 16384;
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

  let pc = le16(h, 6);
  let pagingByte = 0;
  let is128 = false;
  let dataPos = 30;

  if (pc === 0) {
    // A program counter of zero says a v2 or v3 file follows: the two bytes
    // after this header are the length of the extended one.
    if (bytes.length < 32) throw new Error('This .z80 file is truncated.');
    const extLen = le16(h, 30);
    if (bytes.length < 32 + extLen) throw new Error('This .z80 file is truncated.');
    pc = le16(h, 32);
    const v3 = extLen > 23;
    const hwMode = h[34];
    // A v3 file calls mode 3 a 48K with a Disciple, where a v2 file's is the
    // 128K; above it the 128K, +2, +3, Pentagon and Scorpion page their RAM,
    // and the 48K modes have none. The Timex machines begin at 14.
    is128 = hwMode >= (v3 ? 4 : 3) && hwMode < 14;
    pagingByte = h[35];
    dataPos = 32 + extLen;
  }

  if (is128 !== machine.is128) {
    machine.is128 = is128;
    machine.updatePages();
  }

  if (dataPos === 30) {
    // A v1 file holds the 48K as one block, compressed or not.
    const mem = new Uint8Array(49152);
    if (compressed) {
      const res = rleDecompress(bytes.subarray(dataPos), mem);
      if (res.written < 49152) throw new Error('The compressed .z80 memory block is incomplete.');
    } else {
      if (bytes.length < dataPos + 49152) throw new Error('This .z80 file is truncated.');
      mem.set(bytes.subarray(dataPos, dataPos + 49152));
    }
    copy48(machine, mem, 0);
    machine.updatePages();
  } else {
    // A v2 or v3 file holds its memory a 16 KB page at a time: each block is
    // the length of its data, the page it is, and the data itself — a length
    // of 0xFFFF saying 16384 bytes that are not compressed.
    while (dataPos + 3 <= bytes.length) {
      const len = le16(h, dataPos);
      const page = h[dataPos + 2];
      dataPos += 3;
      const size = len === 0xffff ? 16384 : len;
      if (dataPos + size > bytes.length) throw new Error('This .z80 file is truncated.');
      const dest = z80Page(machine, page);
      if (dest) {
        if (len === 0xffff) dest.set(bytes.subarray(dataPos, dataPos + 16384));
        else rleDecompress(bytes.subarray(dataPos, dataPos + size), dest);
      }
      dataPos += size;
    }
    machine.updatePages();
    if (is128) machine.forcePage(pagingByte & 0x3f);
  }

  z.pc = pc & 0xffff;
  z.sp = le16(h, 8) & 0xffff;
  z.intRequested = false;
  z.eiDelay = 0;
  z.halted = false;
  // A snapshot holds no keyboard and no stick of its own: one left down while it
  // was picked is the phone's, and pressed into the restored game it walks the
  // player off on his own, with nothing pressed afterwards changing his mind.
  machine.keys.fill(0);
  machine.kempston = 0;
  machine.inPorts.clear();
  machine.border = border;
  machine.bCount = 0;
  machine.recordBorder(border);
  return true;
}
