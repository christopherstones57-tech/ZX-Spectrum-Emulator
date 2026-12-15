// Writes a .z80 snapshot (version 1, 48K) of the exported game, so an emulator
// loads it at once instead of taking it from the tape.
//
// A version 1 .z80 holds a 30-byte header and the machine's 48K of RAM, from
// 16384 to 65535, uncompressed. The ROM is not in the file: the emulator's own
// 48K ROM fills the first 16K, and its interrupt handler is what ticks the frame
// counter at 23672 that the engine's WAITFRAME waits on.

const RAM_BASE = 0x4000;   // 16384, where the snapshot's memory block starts
const RAM_SIZE = 0xc000;   // the 48K of RAM, up to 65535

/**
 * The snapshot: the header, then the 48K of memory. The machine starts at `org`,
 * where the engine sets itself up, so the game begins at once, exactly as
 * RANDOMIZE USR <org> does after the tape has loaded. `kempston` only tells the
 * emulator which joystick to wire up, as the engine reads that interface when
 * the game has it switched on.
 */
export function makeZ80({ code, org, kempston = true }) {
  if (!org || org < RAM_BASE) throw new Error('the game must load above 16383');
  if (org + code.length > RAM_BASE + RAM_SIZE) throw new Error('the game is too big to fit in 48K (' + (org + code.length) + ' bytes)');

  const header = new Uint8Array(30);
  header[0] = 0;                      // a
  header[1] = 0;                      // f
  header[2] = 0; header[3] = 0;       // bc
  header[4] = 0; header[5] = 0;       // hl
  header[6] = org & 0xff;             // pc: the engine's entry point
  header[7] = (org >> 8) & 0xff;
  header[8] = 0xfe;                   // sp, just below the top as a real Spectrum's
  header[9] = 0xff;
  header[10] = 0x3f;                  // i, as the ROM leaves it
  header[11] = 0;                     // r
  // Border 0, the block is not compressed, and no SamRam, so every emulator reads it.
  header[12] = 0;
  // de, bc', de', hl', a', f' and ix are all 0, as the engine sets its own.
  header[23] = 0x3a;                   // iy, at the system variables, as the ROM's
  header[24] = 0x5c;                   // interrupt routine reaches them through it
  header[27] = 0;                     // the engine starts with DI, so interrupts are off
  header[28] = 0;                     // IFF2
  header[29] = 0x01 | (kempston ? 0x40 : 0);   // interrupt mode 1, and the joystick in use

  const ram = new Uint8Array(RAM_SIZE);
  ram.set(code, org - RAM_BASE);

  const out = new Uint8Array(header.length + ram.length);
  out.set(header, 0);
  out.set(ram, header.length);
  return out;
}

/** What the snapshot leaves out, for the export sheet to say. */
export const Z80_SNAPSHOT_NOTE = 'The snapshot holds the game in 48K of memory and starts it at once. It carries no ROM, so every emulator supplies its own, which ticks the frame counter that the game waits on.';

/** What the 128K snapshot leaves out, for the export sheet to say. */
export const SNA_128_NOTE = 'The 128K snapshot holds the whole 128 — the page the code is in, the bank of pictures and the bank of levels — and starts the game at once. It carries no ROM, so the emulator supplies its own, and it opens on a 128K, not a 48K.';

/**
 * A 128K `.sna` snapshot: the machine's 48K map, then the rest of the 128's
 * banks. The map holds the code at 32768 and the level cells in the bank that is
 * paged at C000; the pictures go in their own bank, and the code pages it in as
 * it draws. A 128K `.sna` keeps the 48K header, then the map, then the program
 * counter, the paging byte and a byte that says no TR-DOS ROM was in the
 * machine, and then every bank the map does not hold, in the order the format
 * keeps them: from bank 0 upwards, so 5, 2 and the paged bank are left out.
 */
export function makeSna128({ code, org, frames, rooms, pagedBank = 6, stackTop = 0xbf00 }) {
  const MAP = 0x4000;          // the map in the file starts at 16384
  const MAP_SIZE = 0xc000;     // and runs to 65535, as a 48K's own does
  const header = new Uint8Array(27);
  // The machine is left as a 48K program finds it: the 48 BASIC ROM's interrupt
  // reads the keyboard and reaches the system variables through I and IY, so both
  // are given the values that ROM leaves in the machine.
  header[0] = 0x3f;               // i
  header[15] = 0x3a;              // iy, at the system variables
  header[16] = 0x5c;
  header[19] = 0x04;               // iff2: the interrupt was on
  header[23] = stackTop & 0xff;   // sp, in the page the code is in
  header[24] = (stackTop >> 8) & 0xff;
  header[25] = 1;              // interrupt mode 1
  header[26] = 0;              // border 0

  const map = new Uint8Array(MAP_SIZE);
  // The code and the small tables, at 32768; the level cells sit at C000 in the
  // bank that is paged there when the game starts.
  map.set(code.subarray(0, Math.min(code.length, 0x4000)), 0x4000);
  map.set(rooms.subarray(0, Math.min(rooms.length, 0x4000)), 0x8000);

  // The banks the map does not hold, in the order the format keeps them: from
  // bank 0 upwards, so the map's own three — 5, 2 and the one paged at C000 —
  // are left out, and the game's pictures are in bank 4.
  const order = [0, 1, 3, 4, 7];
  const banks = new Uint8Array(order.length * 0x4000);
  order.forEach((bank, at) => {
    if (bank === 4) banks.set(frames.subarray(0, Math.min(frames.length, 0x4000)), at * 0x4000);
  });

  const tail = new Uint8Array(4);
  tail[0] = org & 0xff;        // pc, where the engine sets itself up
  tail[1] = (org >> 8) & 0xff;
  // Bit 4 of the port keeps 48 BASIC in the machine, since the game is a 48K
  // program and waits on that ROM's interrupt: the editor ROM's own is left out.
  tail[2] = 0x10 | pagedBank;   // the bank in the window, the screen and the ROM
  tail[3] = 0;                 // no TR-DOS ROM was in the machine

  const out = new Uint8Array(header.length + map.length + tail.length + banks.length);
  out.set(header, 0);
  out.set(map, header.length);
  out.set(tail, header.length + map.length);
  out.set(banks, header.length + map.length + tail.length);
  return out;
}
