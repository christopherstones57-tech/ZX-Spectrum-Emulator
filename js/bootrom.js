// The emulator's own boot ROM.
//
// This is a small Z80 program, assembled here byte by byte, that the machine runs
// when no Sinclair ROM has been imported: it turns the border white, clears the
// screen to white paper with black ink, prints the boot text with its own 8 x 8
// font, then idles while its own loop counts the frames and blinks a cursor. Its
// interrupt handler ticks the frame counter at 23672 as the Sinclair ROM's does,
// and, like that one, does nothing else at all — so a 48K game that waits for a
// frame runs with no Sinclair ROM in the machine, and finds nothing of this ROM's
// own in its memory or on its screen. None of it comes from a Spectrum ROM — it
// is written for this emulator, so the machine always boots to a screen instead
// of an empty one.

const ROM_SIZE = 16384;
const FONT_AT = 0x0200;  // 64 glyphs, eight bytes each
const TABLE_AT = 0x0400; // the lines of text
const COUNTER_AT = 0x5b00; // one byte of RAM the boot screen's idle loop counts in
// The 48K frame counter at 23672, which a 48K program waits on: the Sinclair
// ROM's interrupt handler ticks it, and so does this one — and nothing else, so a
// game that waits for a frame moves a frame at a time with no Sinclair ROM in the
// machine, and nothing of this ROM's own in its memory.
const FRAME_AT = 0x5c78;

// Screen address of a character cell, row 0-23 and column 0-31.
function cellAddress(row, col) {
  return 0x4000 + ((row & 0x18) << 8) + ((row & 7) << 5) + col;
}

const CURSOR_AT = cellAddress(20, 1) + 0x700; // bottom pixel row of the cell

// What the boot screen says: [row, column, text].
const LINES = [
  [4, 11, 'ZX SPECTRUM'],
  [5, 11, '48K / 128K'],
  [8, 8, 'BUILT-IN BOOT ROM'],
  [11, 1, 'THIS EMULATOR BOOTS WITHOUT'],
  [12, 1, 'A SINCLAIR ROM. IMPORT ONE'],
  [13, 1, 'IN MENU - BOOT ROMS TO RUN'],
  [14, 1, 'BASIC AND LOAD TAPES.']
];

// 8 x 8 glyphs for ASCII 0x20 to 0x5F, eight bytes each, bit 7 is the left
// pixel. Eight glyphs a line, in character order.
const FONT_HEX =
  '0000000000000000' + // space
  '2020202020002000' + // !
  '5050000000000000' + // "
  '5050F850F8505000' + // #
  '2078A07028F02000' + // $
  'C8C8102040989800' + // %
  '40A040A890680000' + // &
  '2020000000000000' + // '
  '1020404040201000' + // (
  '4020101010204000' + // )
  '005020F820500000' + // *
  '002020F820200000' + // +
  '0000000000202040' + // ,
  '000000F800000000' + // -
  '0000000000606000' + // .
  '0008102040800000' + // /
  '708898A8C8887000' + // 0
  '2060202020207000' + // 1
  '708808102040F800' + // 2
  '7088083008887000' + // 3
  '10305090F8101000' + // 4
  'F88080F008887000' + // 5
  '304080F088887000' + // 6
  'F808102040404000' + // 7
  '7088887088887000' + // 8
  '7088887808106000' + // 9
  '0060600060600000' + // :
  '0060600060204000' + // ;
  '0810204020100800' + // <
  '0000F800F8000000' + // =
  '8040201020408000' + // >
  '7088081020002000' + // ?
  '70880868A8987000' + // @
  '708888F888888800' + // A
  'F08888F08888F000' + // B
  '7088808080887000' + // C
  'F08888888888F000' + // D
  'F88080F08080F800' + // E
  'F88080F080808000' + // F
  '708880B888887800' + // G
  '888888F888888800' + // H
  '7020202020207000' + // I
  '3810101010906000' + // J
  '8890A0C0A0908800' + // K
  '808080808080F800' + // L
  '88D8A88888888800' + // M
  '88C8A89888888800' + // N
  '7088888888887000' + // O
  'F08888F080808000' + // P
  '70888888A0906800' + // Q
  'F08888F0A0908800' + // R
  '7088807008887000' + // S
  'F820202020202000' + // T
  '8888888888887000' + // U
  '8888888888502000' + // V
  '888888A8A8D88800' + // W
  '8888502050888800' + // X
  '8888502020202000' + // Y
  'F80810204080F800' + // Z
  '7040404040407000' + // [
  '0080402010080000' + // backslash
  '7010101010107000' + // ]
  '2050880000000000' + // ^
  '00000000000000F8';  // _

function assemble() {
  const rom = new Uint8Array(ROM_SIZE);
  const labels = {};
  const patches = [];
  let p = 0;

  const org = (addr) => { p = addr; };
  const mark = (name) => { labels[name] = p; };
  const db = (...bytes) => {
    for (const b of bytes) rom[p++] = b & 0xff;
  };
  // Jumps and calls are filled in once every label is known.
  const jump = (op, name) => {
    const at = p;
    db(op, 0, 0);
    patches.push({ at, name });
  };

  // 0x0000: the machine starts here, so step over the interrupt vector.
  org(0x0000);
  jump(0xc3, 'start'); // JP start

  // 0x0038: the 50 Hz interrupt, which counts the frames — and nothing else.
  // A game that runs with no Sinclair ROM in the machine is given this handler
  // for its every frame, so it does exactly what the Sinclair ROM's does: it
  // ticks the frame counter at 23672, which is the one thing such a game asks of
  // its ROM. Its own housekeeping — the counter of the cursor's blink, and the
  // cursor itself, which is a byte of the screen — would land in the game's
  // memory and on its picture instead, once a frame and once every sixteen, so
  // that is all done by the idle loop below, which only this ROM runs.
  org(0x0038);
  db(0xf5);                                  // PUSH AF
  db(0xe5);                                  // PUSH HL
  db(0x2a, FRAME_AT & 0xff, FRAME_AT >> 8);  // LD HL,(23672): a 48K game's frame
  db(0x23);                                   // INC HL
  db(0x22, FRAME_AT & 0xff, FRAME_AT >> 8);  // LD (23672),HL
  db(0xe1);                                   // POP HL
  db(0xf1);                                   // POP AF
  db(0xfb);                                   // EI
  db(0xed, 0x4d);                             // RETI

  // 0x0066: the NMI vector, which this machine never uses.
  org(0x0066);
  db(0xed, 0x45); // RETN

  // 0x0100: the boot program.
  org(0x0100);
  mark('start');
  db(0xf3);                     // DI
  db(0x31, 0xff, 0xff);         // LD SP,0xFFFF
  db(0x3e, 0x07);               // LD A,7
  db(0xd3, 0xfe);               // OUT (0xFE),A: white border
  db(0x21, 0x00, 0x40);         // LD HL,0x4000
  db(0x11, 0x01, 0x40);         // LD DE,0x4001
  db(0x01, 0xff, 0x17);         // LD BC,0x17FF
  db(0x36, 0x00);               // LD (HL),0
  db(0xed, 0xb0);               // LDIR: clear the pixels
  db(0x21, 0x00, 0x58);         // LD HL,0x5800
  db(0x11, 0x01, 0x58);         // LD DE,0x5801
  db(0x01, 0xff, 0x02);         // LD BC,0x02FF
  db(0x3e, 0x38);               // LD A,0x38: white paper, black ink
  db(0x77);                      // LD (HL),A
  db(0xed, 0xb0);               // LDIR: fill the attributes
  db(0xaf);                      // XOR A
  db(0x32, COUNTER_AT & 0xff, COUNTER_AT >> 8); // LD (counter),A
  db(0x32, FRAME_AT & 0xff, FRAME_AT >> 8); // LD (23672),A: the 48K frame counter
  db(0x32, (FRAME_AT + 1) & 0xff, (FRAME_AT + 1) >> 8); // and its high byte
  db(0xdd, 0x21, TABLE_AT & 0xff, TABLE_AT >> 8); // LD IX,table

  // Each entry of the table is a cell address, the characters and a nul.
  mark('line');
  db(0xdd, 0x6e, 0x00);         // LD L,(IX+0)
  db(0xdd, 0x66, 0x01);         // LD H,(IX+1)
  db(0xdd, 0x23);                // INC IX
  db(0xdd, 0x23);                // INC IX
  db(0x7c);                       // LD A,H
  db(0xfe, 0xff);                 // CP 0xFF
  jump(0xc2, 'line-ok');          // JP NZ,line-ok
  db(0x7d);                       // LD A,L
  db(0xfe, 0xff);                 // CP 0xFF
  jump(0xca, 'idle');             // JP Z,idle: 0xFFFF ends the table
  mark('line-ok');
  db(0xe5);                       // PUSH HL
  db(0xfd, 0xe1);                 // POP IY: IY holds the cell address

  mark('char');
  db(0xdd, 0x7e, 0x00);          // LD A,(IX+0)
  db(0xb7);                       // OR A
  jump(0xca, 'next-line');        // JP Z,next-line
  jump(0xcd, 'draw');             // CALL draw
  jump(0xc3, 'char');             // JP char

  mark('next-line');
  db(0xdd, 0x23);                 // INC IX: step over the nul
  jump(0xc3, 'line');             // JP line

  // Draw the glyph of the character in A at the cell in IY, then move to the
  // next cell.
  mark('draw');
  db(0xfd, 0xe5);                 // PUSH IY
  db(0xe1);                        // POP HL
  db(0xe5);                        // PUSH HL: keep the cell address
  db(0xd6, 0x20);                 // SUB 0x20: the font starts at space
  db(0x6f);                        // LD L,A
  db(0x26, 0x00);                  // LD H,0
  db(0x29);                        // ADD HL,HL
  db(0x29);                        // ADD HL,HL
  db(0x29);                        // ADD HL,HL: eight bytes a glyph
  db(0x11, FONT_AT & 0xff, FONT_AT >> 8); // LD DE,font
  db(0x19);                        // ADD HL,DE
  db(0xeb);                        // EX DE,HL: DE is the glyph
  db(0xe1);                        // POP HL: the cell address again
  db(0x06, 0x08);                  // LD B,8
  mark('row');
  db(0x1a);                        // LD A,(DE)
  db(0x77);                        // LD (HL),A
  db(0x13);                        // INC DE
  db(0x24);                        // INC H: the next pixel row of the cell
  db(0x10, 0xfa);                  // DJNZ row (six bytes back)
  db(0x11, 0x00, 0x08);           // LD DE,0x0800
  db(0xb7);                        // OR A
  db(0xed, 0x52);                  // SBC HL,DE: back to the first row
  db(0x23);                        // INC HL: the next cell
  db(0xe5);                        // PUSH HL
  db(0xfd, 0xe1);                  // POP IY
  db(0xdd, 0x23);                  // INC IX
  db(0xc9);                        // RET

  // Idle: the interrupt has counted the frame, and the cursor blinks every
  // sixteen of them. Both are done here rather than in the handler, so a game
  // that runs with this ROM is given nothing but its frame counter.
  mark('idle');
  db(0xfb);                        // EI
  mark('wait');
  db(0x76);                        // HALT: the interrupt counted the frame
  db(0x3a, COUNTER_AT & 0xff, COUNTER_AT >> 8); // LD A,(counter)
  db(0x3c);                        // INC A
  db(0x32, COUNTER_AT & 0xff, COUNTER_AT >> 8); // LD (counter),A
  db(0xe6, 0x0f);                  // AND 0x0F: toggle every 16 frames
  jump(0xc2, 'wait');              // JP NZ,wait
  db(0x21, CURSOR_AT & 0xff, CURSOR_AT >> 8); // LD HL,cursor
  db(0x7e);                        // LD A,(HL)
  db(0xee, 0xff);                  // XOR 0xFF
  db(0x77);                        // LD (HL),A
  jump(0xc3, 'wait');              // JP wait

  // The text: a cell address, the characters and a nul per line.
  org(TABLE_AT);
  for (const [row, col, text] of LINES) {
    const addr = cellAddress(row, col);
    db(addr & 0xff, addr >> 8);
    for (let i = 0; i < text.length; i++) db(text.charCodeAt(i));
    db(0x00);
  }
  db(0xff, 0xff); // end of the table

  org(FONT_AT);
  for (let i = 0; i + 1 < FONT_HEX.length; i += 2) {
    db(parseInt(FONT_HEX.slice(i, i + 2), 16));
  }

  for (const patch of patches) {
    const addr = labels[patch.name];
    rom[patch.at + 1] = addr & 0xff;
    rom[patch.at + 2] = (addr >> 8) & 0xff;
  }
  return rom;
}

export const BOOT_ROM = assemble();

// ------------------------------------------------------------- the 128K's ROM
//
// The 128K has a ROM of its own, which is not the 48K's with a different screen:
// this one brings the machine up on the menu a 128 shows — the title bar, the five
// bars of its menu and the lines that say what a bar needs — and it reads the
// keyboard and the joystick, so the cursor keys or the stick move the highlight
// from bar to bar and ENTER picks the one it is on. Like the 48K's built-in ROM
// it has no BASIC and loads no tapes: a picked bar says that a Sinclair ROM is
// what runs it.

const FONT_128_AT = 0x0d00;   // the same 64 glyphs as above, eight bytes each
const TEXT_128_AT = 0x0800;   // a cell address, the words and a nul per line
const MSG_128_AT = 0x0c00;    // what a picked bar says
const INDEX_128_AT = 0x5b00;  // the highlighted bar, 0 to 4
const BARS_AT = 0x5907;       // the attributes of the top bar, 14 cells wide
const BARS_ROW = 0x20;        // the next bar is the next screen row
const BAR_COUNT = 5;
const BAR_WIDTH = 14;

function assemble128() {
  const rom = new Uint8Array(ROM_SIZE);
  const labels = {};
  const patches = [];
  let p = 0;

  const org = (addr) => { p = addr; };
  const mark = (name) => { labels[name] = p; };
  const db = (...bytes) => {
    for (const b of bytes) rom[p++] = b & 0xff;
  };
  // Jumps, calls and the short jumps are filled in once every label is known.
  const jump = (op, name) => {
    const at = p;
    db(op, 0, 0);
    patches.push({ at, name, rel: false });
  };
  const rj = (op, name) => {
    const at = p;
    db(op, 0);
    patches.push({ at, name, rel: true });
  };

  // 0x0000: the machine starts here, so step over the interrupt vector.
  org(0x0000);
  jump(0xc3, 'start');

  // 0x0038: the frame interrupt, which this ROM only has to acknowledge.
  org(0x0038);
  db(0xfb);                 // EI
  db(0xed, 0x4d);           // RETI
  org(0x0066);
  db(0xed, 0x45);           // RETN

  // 0x0100: the boot program.
  org(0x0100);
  mark('start');
  db(0xf3);                      // DI
  db(0x31, 0xff, 0xff);          // LD SP,0xFFFF
  db(0x3e, 0x07);                // LD A,7
  db(0xd3, 0xfe);                // OUT (0xFE),A: white border
  db(0x21, 0x00, 0x40);          // LD HL,0x4000
  db(0x11, 0x01, 0x40);          // LD DE,0x4001
  db(0x01, 0xff, 0x17);          // LD BC,0x17FF
  db(0x36, 0x00);                // LD (HL),0
  db(0xed, 0xb0);                 // LDIR: clear the pixels
  db(0x21, 0x00, 0x58);          // LD HL,0x5800
  db(0x11, 0x01, 0x58);          // LD DE,0x5801
  db(0x01, 0xff, 0x02);          // LD BC,0x02FF
  db(0x36, 0x38);                 // LD (HL),0x38: black on white
  db(0xed, 0xb0);                 // LDIR: fill the cells' colours
  // The title row is a black bar with white writing on it.
  db(0x21, 0x00, 0x58);          // LD HL,0x5800
  db(0x06, 0x20);                 // LD B,32
  db(0x3e, 0x07);                 // LD A,0x07: white ink, black paper
  mark('title-row');
  db(0x77);                        // LD (HL),A
  db(0x23);                        // INC HL
  rj(0x10, 'title-row');          // DJNZ title-row
  // The words: the title, the bars and the lines under them.
  db(0x21, TEXT_128_AT & 0xff, TEXT_128_AT >> 8); // LD HL,text
  jump(0xcd, 'print-table');
  // The highlight starts on the top bar, which is the Tape Loader.
  db(0xaf);                        // XOR A
  db(0x32, INDEX_128_AT & 0xff, INDEX_128_AT >> 8); // LD (index),A
  jump(0xcd, 'draw-bars');
  db(0xfb);                        // EI

  // The menu: a bar is chosen with the keys or the stick, and picked with ENTER.
  mark('menu');
  db(0x01, 0xfe, 0xbf);          // LD BC,0xBFFE: the row ENTER is in
  db(0xed, 0x78);                  // IN A,(C)
  db(0xcb, 0x47);                  // BIT 0,A
  jump(0xca, 'picked');           // JP Z,picked
  db(0xdb, 0x1f);                  // IN A,(0x1F): the Kempston stick
  db(0xcb, 0x67);                  // BIT 4,A: the fire button
  jump(0xc2, 'picked');           // JP NZ,picked
  // CAPS SHIFT and 7 is the cursor up, and CAPS SHIFT and 6 the cursor down.
  db(0x01, 0xfe, 0xfe);          // LD BC,0xFEFE: the shift row
  db(0xed, 0x78);                  // IN A,(C)
  db(0xcb, 0x47);                  // BIT 0,A: CAPS SHIFT
  jump(0xca, 'cursors');          // JP Z,cursors
  jump(0xc3, 'stick');            // JP stick
  mark('cursors');
  db(0x01, 0xfe, 0xef);          // LD BC,0xEFFE: the row 7 and 6 are in
  db(0xed, 0x78);                  // IN A,(C)
  db(0xcb, 0x5f);                  // BIT 3,A: 7 is the cursor up
  jump(0xca, 'up');               // JP Z,up
  db(0xcb, 0x67);                  // BIT 4,A: 6 is the cursor down
  jump(0xca, 'down');             // JP Z,down
  mark('stick');
  db(0xdb, 0x1f);                  // IN A,(0x1F)
  db(0xcb, 0x5f);                  // BIT 3,A: up
  jump(0xc2, 'up');               // JP NZ,up
  db(0xcb, 0x57);                  // BIT 2,A: down
  jump(0xc2, 'down');             // JP NZ,down
  jump(0xc3, 'menu');             // JP menu
  mark('up');
  jump(0xcd, 'move-up');
  jump(0xcd, 'wait-repeat');
  jump(0xc3, 'menu');
  mark('down');
  jump(0xcd, 'move-down');
  jump(0xcd, 'wait-repeat');
  jump(0xc3, 'menu');
  // A picked bar has no program behind it in this ROM.
  mark('picked');
  db(0x21, MSG_128_AT & 0xff, MSG_128_AT >> 8); // LD HL,message
  db(0x11, 0x60, 0x50);          // LD DE,0x5060: row 19, column 0
  jump(0xcd, 'print-string');
  jump(0xcd, 'wait-repeat');
  jump(0xc3, 'menu');

  // A direction or the stick that is still held moves the highlight again after
  // a short wait, as a held key repeats on a 128, so holding the stick takes
  // the highlight on down the bars instead of moving it once.
  mark('wait-repeat');
  db(0x11, 0x00, 0x30);          // LD DE,0x3000: about a tenth of a second
  mark('wait-repeat-spin');
  db(0x1b);                         // DEC DE
  db(0x7a);                         // LD A,D
  db(0xb3);                         // OR E
  rj(0x20, 'wait-repeat-spin');     // JR NZ,wait-repeat-spin
  db(0xc9);                         // RET

  // The highlight moves round the five bars.
  mark('move-up');
  db(0x3a, INDEX_128_AT & 0xff, INDEX_128_AT >> 8); // LD A,(index)
  db(0xb7);                         // OR A
  rj(0x20, 'up-dec');             // JR NZ,up-dec
  db(0x3e, BAR_COUNT);             // LD A,5
  mark('up-dec');
  db(0x3d);                         // DEC A
  db(0x32, INDEX_128_AT & 0xff, INDEX_128_AT >> 8);
  jump(0xc3, 'draw-bars');
  mark('move-down');
  db(0x3a, INDEX_128_AT & 0xff, INDEX_128_AT >> 8); // LD A,(index)
  db(0x3c);                         // INC A
  db(0xfe, BAR_COUNT);              // CP 5
  rj(0x38, 'down-store');         // JR C,down-store
  db(0xaf);                         // XOR A
  mark('down-store');
  db(0x32, INDEX_128_AT & 0xff, INDEX_128_AT >> 8);
  jump(0xc3, 'draw-bars');

  // The five bars in black on white, and the one that is picked in black on
  // bright cyan, which is how a 128 shows the bar ENTER will take.
  mark('draw-bars');
  db(0x21, BARS_AT & 0xff, BARS_AT >> 8); // LD HL,the top bar
  db(0x06, BAR_COUNT);              // LD B,5
  mark('bars-row');
  db(0xc5);                         // PUSH BC
  db(0x06, BAR_WIDTH);              // LD B,14
  db(0x3e, 0x38);                   // LD A,0x38: black on white
  mark('bars-fill');
  db(0x77);                         // LD (HL),A
  db(0x23);                         // INC HL
  rj(0x10, 'bars-fill');          // DJNZ bars-fill
  db(0x11, BARS_ROW - BAR_WIDTH, 0x00); // LD DE,18: the rest of the row
  db(0x19);                         // ADD HL,DE
  db(0xc1);                         // POP BC
  rj(0x10, 'bars-row');           // DJNZ bars-row
  db(0x3a, INDEX_128_AT & 0xff, INDEX_128_AT >> 8); // LD A,(index)
  db(0x6f);                         // LD L,A
  db(0x26, 0x00);                   // LD H,0
  db(0x29, 0x29, 0x29, 0x29, 0x29); // ADD HL,HL five times: one row a bar
  db(0x11, BARS_AT & 0xff, BARS_AT >> 8); // LD DE,the top bar
  db(0x19);                         // ADD HL,DE
  db(0x06, BAR_WIDTH);              // LD B,14
  db(0x3e, 0x68);                   // LD A,0x68: black on bright cyan
  mark('bars-cyan');
  db(0x77);                         // LD (HL),A
  db(0x23);                         // INC HL
  rj(0x10, 'bars-cyan');          // DJNZ bars-cyan
  db(0xc9);                         // RET

  // The lines of the screen: a cell address, the words and a nul per line, and
  // 0xFF as a low byte of an address ends the table.
  mark('print-table');
  mark('pt-next');
  db(0x7e);                         // LD A,(HL)
  db(0x23);                         // INC HL
  db(0xfe, 0xff);                    // CP 0xFF
  db(0xc8);                         // RET Z
  db(0x5f);                         // LD E,A
  db(0x7e);                         // LD A,(HL)
  db(0x23);                         // INC HL
  db(0xfe, 0xff);                    // CP 0xFF
  db(0xc8);                         // RET Z
  db(0x57);                         // LD D,A
  jump(0xcd, 'print-string');
  rj(0x18, 'pt-next');            // JR pt-next

  // A line of words at a cell, then the next cell along.
  mark('print-string');
  mark('ps-next');
  db(0x7e);                         // LD A,(HL)
  db(0x23);                         // INC HL
  db(0xb7);                         // OR A
  db(0xc8);                         // RET Z
  db(0xe5);                         // PUSH HL: the rest of the line
  db(0x62);                         // LD H,D
  db(0x6b);                         // LD L,E
  jump(0xcd, 'draw-char');
  db(0x54);                         // LD D,H
  db(0x5d);                         // LD E,L
  db(0xe1);                         // POP HL
  rj(0x18, 'ps-next');            // JR ps-next

  // The glyph of the character in A at the cell in HL, then the next cell in HL.
  mark('draw-char');
  db(0xe5);                         // PUSH HL: the cell
  db(0xd6, 0x20);                    // SUB 0x20: the font starts at space
  db(0x6f);                         // LD L,A
  db(0x26, 0x00);                   // LD H,0
  db(0x29, 0x29, 0x29);            // ADD HL,HL three times: eight bytes a glyph
  db(0x11, FONT_128_AT & 0xff, FONT_128_AT >> 8); // LD DE,font
  db(0x19);                         // ADD HL,DE
  db(0xeb);                         // EX DE,HL: DE is the glyph
  db(0xe1);                         // POP HL: the cell
  db(0xe5);                         // PUSH HL: kept for the next cell
  db(0x06, 0x08);                    // LD B,8
  mark('dc-row');
  db(0x1a);                         // LD A,(DE)
  db(0x77);                         // LD (HL),A
  db(0x13);                         // INC DE
  db(0x24);                         // INC H: the next pixel row of the cell
  rj(0x10, 'dc-row');             // DJNZ dc-row
  db(0xe1);                         // POP HL: the cell
  db(0x23);                         // INC HL: the next cell
  db(0xc9);                         // RET

  // What the screen says: [cell address, the words, 0x00] and 0xFFFF to end.
  org(TEXT_128_AT);
  const line = (addr, text) => {
    db(addr & 0xff, addr >> 8);
    for (let i = 0; i < text.length; i++) db(text.charCodeAt(i));
    db(0x00);
  };
  line(0x4001, 'ZX SPECTRUM 128');
  line(0x4807, ' Tape Loader ');
  line(0x4827, ' 128 BASIC    ');
  line(0x4847, ' Calculator   ');
  line(0x4867, ' 48 BASIC     ');
  line(0x4887, ' Tape Tester  ');
  line(0x48e1, 'THIS EMULATOR BOOTS WITHOUT A');
  line(0x4901, 'SINCLAIR 128 ROM: IMPORT ONE');
  line(0x4921, 'IN MENU - BOOT ROMS TO RUN');
  line(0x4941, '128 BASIC AND LOAD TAPES.');
  line(0x50a1, 'CURSOR KEYS OR THE STICK CHOOSE');
  line(0x50c1, 'ENTER PICKS A BAR.');
  db(0xff, 0xff);

  org(MSG_128_AT);
  for (const ch of 'THIS OPTION NEEDS A SINCLAIR ROM') db(ch.charCodeAt(0));
  db(0x00);

  // The same 8 x 8 glyphs as the 48K's screen, in the same order.
  org(FONT_128_AT);
  for (let i = 0; i + 1 < FONT_HEX.length; i += 2) {
    db(parseInt(FONT_HEX.slice(i, i + 2), 16));
  }

  for (const patch of patches) {
    const addr = labels[patch.name];
    if (patch.rel) rom[patch.at + 1] = (addr - (patch.at + 2)) & 0xff;
    else {
      rom[patch.at + 1] = addr & 0xff;
      rom[patch.at + 2] = (addr >> 8) & 0xff;
    }
  }
  return rom;
}

export const BOOT_ROM_128 = assemble128();
