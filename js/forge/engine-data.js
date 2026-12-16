// Turns a project into the data blocks the exported Z80 engine reads.
// Sprite blocks hold eight pre-shifted copies so the engine never shifts pixels.
import { DEATH, DIRECTIONS, IDLE, ITEM_KINDS, LIMITS, ROOM_COLS, ROOM_ROWS, TUNE_STEPS, arcJump, itemKindIndex, jumpOn, jumpStrength, verticalMovement } from './model.js';

const BEHAVIOUR_CODE = { patrolH: 0, patrolV: 1, hop: 4, chase: 2, static: 3 };

// A slice of the speaker's loop in SNDCORE (js/engine.js) is a hundred and
// twenty-eight steps, and a step of it is twenty-six T-states. The engine
// spends those steps through the game's own work as well as while the next
// frame is waited for, so a note's half period is the steps it was written
// with and the speaker is kept going all through the frame: played only while
// the next frame was waited for, the game's own work was a silence in every
// step and a note was heard chopped at fifty hertz. The work's own steps are
// taken off the half period as they are spent, so the note keeps its pitch
// whatever the level's work leaves of the frame.
export const TUNE_SLICE = 128;

// The engine asks for effects in this order, matching BEHAVIOURS' SFX_EVENTS in model.js.
const SND_EVENTS = ['collect', 'hit', 'goal', 'step'];

// The letters the engine's own font has, in the order its FONT table keeps
// them (js/engine.js): a nought to a nine, the letters A to Z, then a space
// and a dash. The title the game opens on is written in them, as the panel is.
const FONT_CHARS = '0123456789ABCDEFGHIJKLMNOPQRSTUVWXYZ -';
const FONT_SPACE = FONT_CHARS.length - 2;

/**
 * A line of text as the letters of the engine's font, and no more than the
 * limit: a letter the font has none of is a space, so the line is never a
 * wrong one on the picture.
 */
function fontLine(text, limit) {
  const codes = [];
  for (const ch of String(text == null ? '' : text).toUpperCase()) {
    if (codes.length >= limit) break;
    const at = FONT_CHARS.indexOf(ch);
    codes.push(at >= 0 ? at : FONT_SPACE);
  }
  return codes;
}

// A frame of the 48K is the sixty-nine thousand, eight hundred and eighty-eight
// T-states the machine runs in, and the engine counts a note in those frames:
// the tune's own time is kept in this frame, not in the twenty milliseconds of
// a fiftieth, since the machine runs fifty and a bit a second (50.08) and a
// tune timed in twentieths of a second was a step longer every roll — seven
// and two tenths of a second written as three hundred and sixty-five frames
// of nineteen point nine seven, which is seven point two nine, ninety
// milliseconds a roll, and the notes after the first were heard late.
const FRAME_MS = 69888 / 3500;

/** Beeper half-period in loop steps: a step is twenty-six T-states of SNDCORE. */
function beeperDelay(midi) {
  const hz = 440 * Math.pow(2, ((midi == null ? 72 : midi) - 69) / 12);
  // 67307 is the 3,500,000 T-states of a second in half, over the 26 of a step,
  // and the steps are spent back to back while the frame is waited for, so a
  // half period of the note's own steps is heard at the pitch it was written with.
  // The loop spends its steps a hair short of the twenty-six it is counted as
  // (the last turn of the loop is one branch fewer), so the speaker toggles a
  // hair early: half a step is added, which is the sharpness the loop was heard
  // at, and the note is heard at the pitch it was written with.
  return Math.max(1, Math.min(65535, Math.round(67307 / Math.max(20, hz) + 0.5)));
}

export function buildGameData(project, report, keyToSpectrum, options = {}) {
  // A 128 build keeps its pictures and its levels in two of the 128's own banks,
  // so the page the code sits in has only the code and the small tables to hold:
  // it takes more of both than a 48K build, which keeps everything in its 32K.
  const banked = !!options.banked;
  const roomLimit = banked ? LIMITS.rooms128 : LIMITS.rooms;
  const frameLimit = banked ? LIMITS.spriteBlocks128 : LIMITS.spriteBlocks;
  const playerChar = project.characters.find((c) => c.role === 'player') || project.characters[0];
  const enemies = project.characters.filter((c) => c.role === 'enemy').slice(0, Math.max(0, LIMITS.characters - 1));
  const chars = [playerChar, ...enemies].filter(Boolean);
  if (!playerChar) report.errors.push('There is no player character. Design one in the Player tab first.');

  // The hero needs no pictures for a direction its controls cannot walk in;
  // enemies still patrol and chase up and down whatever the controls are.
  const vertical = verticalMovement(project);
  const framesIn = (c, dir) => {
    // The hero keeps an idle and a death animation; an enemy walks its patrol.
    if ((dir === IDLE || dir === DEATH) && c.role !== 'player') return [];
    if (!vertical && c.role === 'player' && (dir === 'up' || dir === 'down')) return [];
    const anim = c.anims && c.anims[dir];
    return (anim && anim.frames) || [];
  };
  // The engine holds six lists for every character: the four directions, idle
  // and death.
  const animDirs = [...DIRECTIONS, IDLE, DEATH];

  /* ---------------------------------------------------- animation sprites */
  const usedIds = [];
  chars.forEach((c) => {
    animDirs.forEach((dir) => {
      framesIn(c, dir).forEach((id) => { if (!usedIds.includes(id)) usedIds.push(id); });
    });
  });
  const blocks = [];
  const blockIndex = new Map();
  usedIds.forEach((id) => {
    if (blocks.length >= frameLimit) return;
    const sprite = project.sprites.find((s) => s.id === id);
    if (!sprite || sprite.size !== 16) return;
    blockIndex.set(id, blocks.length);
    blocks.push(sprite);
  });
  if (blocks.length < usedIds.length) {
    report.warnings.push('Only ' + frameLimit + ' animation frames fit in ' + (banked ? 'the 128K engine' : 'the 48K engine') + '; the rest were left out.');
  }

  const spriteBytes = [];
  const spriteAttrs = [];
  // The paper each frame is drawn in where the room's own paper there is the
  // frame's ink, which would draw it as nothing at all: a hero of the same
  // colour as the block it walks over is drawn in its own paper instead.
  const spritePapers = [];
  blocks.forEach((sprite) => {
    spriteAttrs.push((sprite.ink & 7) | (sprite.bright ? 0x40 : 0));
    spritePapers.push((sprite.paper & 7) << 3);
    // Eight copies, one for each of the eight pixels an x can leave the sprite
    // off by: with a copy for every other pixel a hero walking an odd number of
    // pixels a frame was drawn a pixel to one side every other frame, which is
    // the stutter its walk had. The copy drawn at a cell's left edge is the
    // sprite moved that many pixels to the LEFT, so its pixel at q is the
    // copy's at q + off: reading q - off draws it the same distance to the
    // RIGHT of the hero instead, and it swings by twice the offset.
    // Only the copy's pixels are stored: the mask it is drawn through is those
    // same bytes with every bit turned over, so the engine makes the mask with a
    // CPL rather than reading one, and a frame takes half the room it did.
    for (let off = 0; off < 8; off++) {
      for (let y = 0; y < 16; y++) {
        for (let j = 0; j < 3; j++) {
          let bits = 0;
          for (let bit = 0; bit < 8; bit++) {
            const x = j * 8 + bit - off;
            const set = x >= 0 && x < 16 ? sprite.px[y * 16 + x] : 0;
            if (set) bits |= 1 << (7 - bit);
          }
          spriteBytes.push(bits);
        }
      }
    }
  });

  /* ------------------------------------------------- animation frame lists */
  const animBytes = [];
  const chartabLines = [];
  chars.forEach((c) => {
    animDirs.forEach((dir) => {
      const frames = framesIn(c, dir).map((id) => blockIndex.get(id)).filter((v) => v != null);
      const offset = animBytes.length;
      frames.forEach((i) => animBytes.push(i));
      chartabLines.push('  db ' + frames.length + ',' + Math.max(1, Math.min(20, c.animSpeed || 6)));
      chartabLines.push('  dw ANIMLISTS+' + offset);
    });
  });

  /* --------------------------------------------------------------- blocks */
  const tiles = project.tiles.slice(0, LIMITS.tiles);
  if (project.tiles.length > LIMITS.tiles) {
    report.warnings.push('Only the first ' + LIMITS.tiles + ' level blocks fit in the engine.');
  }
  const tileBytes = [];
  tiles.forEach((tile) => {
    const sprite = project.sprites.find((s) => s.id === tile.spriteId);
    for (let y = 0; y < 8; y++) {
      let bits = 0;
      for (let x = 0; x < 8; x++) {
        if (sprite && sprite.size === 8 && sprite.px[y * 8 + x]) bits |= 1 << (7 - x);
      }
      tileBytes.push(bits);
    }
    tileBytes.push(sprite ? ((sprite.ink & 7) | ((sprite.paper & 7) << 3) | (sprite.bright ? 0x40 : 0)) : 0);
    // The flags the engine reads: solid, deadly, pickup, goal, a key you carry
    // and a door, and in the two top bits the colour of the key or the door.
    const kind = tile.item ? tile.itemKind : tile.door ? tile.doorKind : null;
    tileBytes.push((tile.solid ? 1 : 0) | (tile.deadly ? 2 : 0) | (tile.collect ? 4 : 0) | (tile.goal ? 8 : 0)
      | (tile.item ? 16 : 0) | (tile.door ? 32 : 0) | (itemKindIndex(kind) << 6));
  });

  // The block of each colour a key can be, so the key a hero puts down takes a
  // picture of its own colour: a colour the palette has no key of leaves nothing
  // behind, and the key is simply lost.
  const itemTable = ITEM_KINDS.map((_, at) =>
    tiles.findIndex((t) => t.item && itemKindIndex(t.itemKind) === at) + 1);

  /* ---------------------------------------------------------------- rooms */
  const rooms = project.rooms.slice(0, roomLimit);
  if (project.rooms.length > roomLimit) {
    report.warnings.push('Only the first ' + roomLimit + ' levels fit in ' + (banked ? 'the 128K engine' : 'the 48K engine') + '.');
  }
  const tileIndexById = new Map(project.tiles.map((t, i) => [t.id, i]));
  const roomBytes = [];
  const linkBytes = [];
  const startBytes = [];
  const objectBytes = [];
  const roomObjects = [];
  // A room's exits, sixteen bytes each room: how many, then four of where they
  // are and the room each one leads to, so a level can be left by more than one
  // way and the hero arrives at the start of the room it leads to.
  const exitBytes = [];
  rooms.forEach((room) => {
    const exits = (room.exits || []).slice(0, 4);
    exitBytes.push(exits.length);
    for (let i = 0; i < 4; i++) {
      const exit = exits[i];
      exitBytes.push(exit ? exit.x & 0xfe : 0, exit ? exit.y & 0xfe : 0,
        exit ? clampInt(exit.room, 0, Math.max(0, rooms.length - 1)) : 0);
    }
    exitBytes.push(0, 0, 0);
  });
  rooms.forEach((room) => {
    for (let i = 0; i < ROOM_COLS * ROOM_ROWS; i++) {
      const cell = room.cells[i] || 0;
      const tile = cell > 0 ? project.tiles[cell - 1] : null;
      const idx = tile ? tileIndexById.get(tile.id) : null;
      roomBytes.push(idx != null && idx < tiles.length ? idx + 1 : 0);
    }
    ['left', 'right', 'up', 'down'].forEach((dir) => {
      const target = room.links ? room.links[dir] : -1;
      linkBytes.push(target != null && target >= 0 && target < rooms.length ? target : 0xff);
    });
    const start = room.objects.find((o) => o.type === 'start') || { x: 32, y: 160 };
    startBytes.push(start.x & 0xfe, start.y & 0xfe);

    const objects = room.objects.filter((o) => o.type === 'enemy').slice(0, LIMITS.enemiesPerRoom);
    if (room.objects.filter((o) => o.type === 'enemy').length > LIMITS.enemiesPerRoom) {
      report.warnings.push('"' + room.name + '" keeps up to ' + LIMITS.enemiesPerRoom + ' enemies in the ROM engine.');
    }
    const roomObjects = [objects.length];
    objects.forEach((obj) => {
      const charIndex = enemies.findIndex((c) => c.id === obj.charId);
      roomObjects.push(obj.x & 0xfe, obj.y & 0xfe, Math.max(8, Math.min(200, obj.range || 64)), charIndex >= 0 ? charIndex + 1 : 0);
    });
    while (roomObjects.length < 33) roomObjects.push(0);
    roomObjects.slice(0, 33).forEach((v) => objectBytes.push(v));
  });

  enemies.forEach((c) => {
    if (c.behaviour === 'chase') {
      report.warnings.push('"' + c.name + '" follows the player in the playtest; the ROM engine walks it left and right instead.');
    }
  });

  /* ----------------------------------------------------------- characters */
  const charsetBytes = [];
  chars.forEach((c) => {
    charsetBytes.push(Math.max(1, Math.min(4, c.speed || 2)));
    charsetBytes.push(BEHAVIOUR_CODE[c.behaviour] != null ? BEHAVIOUR_CODE[c.behaviour] : 0);
  });

  /* ----------------------------------------------------------------- tune */
  const notes = (project.tune.notes || []).slice().sort((a, b) => a.at - b.at);
  const tuneBytes = [];
  const stepMs = project.tune.stepMs || 130;
  // A note starts where its step falls in the frame the engine counts, and the
  // frames it lasts are the difference of the two starts, not the rounding of
  // its own length: a note of a step and a half rounded on its own was a frame
  // too long or too short every note, and the whole roll was a count of frames
  // that did not end where the tune did. A note written at the same step as
  // the one before it still has a frame of its own in a one-voice engine, and
  // the frame it takes is taken from the next note's start, not from its end.
  let start = 0;
  notes.forEach((note, i) => {
    const endAt = i + 1 < notes.length ? notes[i + 1].at : TUNE_STEPS;
    const endFrame = i + 1 < notes.length
      ? Math.max(Math.round((endAt * stepMs) / FRAME_MS), start + 1)
      : Math.round((TUNE_STEPS * stepMs) / FRAME_MS);
    const frames = Math.max(1, Math.min(255, endFrame - start));
    const delay = beeperDelay(note.pitch);
    tuneBytes.push(delay & 0xff, (delay >> 8) & 0xff, frames);
    start += frames;
  });

  /* ----------------------------------------------------------------- keys */
  const controls = project.settings.controls;
  // A removed control is a key the engine can never see: row 255 selects no
  // keyboard row, so every bit reads back set and the scan never fires it.
  const NEVER = { row: 0xff, mask: 0xff };
  const keys = [controls.left, controls.right, controls.up, controls.down, controls.fire]
    .map((code) => (code ? keyToSpectrum(code) : NEVER));

  /* ----------------------------------------------------------- emit source */
  const lines = [];
  const emitBytes = (label, bytes) => {
    lines.push('');
    lines.push(label + ':');
    if (!bytes.length) { lines.push('  db 0'); return; }
    for (let i = 0; i < bytes.length; i += 16) lines.push('  db ' + bytes.slice(i, i + 16).join(','));
  };
  const emitWords = (label, words) => {
    lines.push('');
    lines.push(label + ':');
    lines.push('  dw ' + (words.length ? words.join(',') : '0'));
  };

  // A copy is forty-eight bytes: three bytes a line, sixteen lines of pixels,
  // with the mask the engine draws it through made from the same bytes.
  emitWords('COPYOFF', [0, 48, 96, 144, 192, 240, 288, 336]);
  // A 128 build keeps its pictures in one of the 128's banks, and its levels in
  // another, both in the window at C000: the page the code is in holds neither,
  // and the pictures are assembled at the end of this source, in that window.
  if (!banked) emitBytes('SPRBLOCKS', spriteBytes);
  emitBytes('SPRATTR', spriteAttrs);
  emitBytes('SPRPAPER', spritePapers);
  emitWords('SPRTAB', blocks.map((_, i) => 'SPRBLOCKS+' + (i * 384)));
  emitBytes('ANIMLISTS', animBytes);
  lines.push('');
  lines.push('CHARTAB:');
  if (chartabLines.length) chartabLines.forEach((l) => lines.push(l));
  else lines.push('  db 0,1', '  dw ANIMLISTS+0');
  emitBytes('CHARSET', charsetBytes);
  emitBytes('TILEDATA', tileBytes);
  emitBytes('ITEMTAB', itemTable);
  lines.push('');
  lines.push('NTILES: db ' + tiles.length);
  // The level cells are a bank of their own in a 128 build, so the level the
  // engine reads is always at the same address, in the window.
  if (banked) lines.push('ROOMCELLS equ 49152');
  else emitBytes('ROOMCELLS', roomBytes);
  emitBytes('ROOMLINKS', linkBytes);
  emitBytes('ROOMSTART', startBytes);
  emitBytes('ROOMOBJ', objectBytes);
  emitBytes('ROOMEXIT', exitBytes);
  lines.push('');
  lines.push('STARTROOM: db ' + clampInt(project.settings.startRoom, 0, Math.max(0, rooms.length - 1)));
  lines.push('LIVESSTART: db ' + clampInt(project.settings.lives, 1, 9));
  // The title the game opens on, as the playtest draws it over the room: the
  // game's own name, and the press that starts it, a line each of the engine's
  // own font (see TITLE in js/engine.js). A name too long for a line of the
  // picture is cut short, since a letter is five pixels and the picture is 256.
  const titleLine = fontLine(project.name || 'Untitled Game', 32);
  const pressLine = fontLine('PRESS FIRE TO START', 32);
  lines.push('TITLETEXT:');
  lines.push('  db ' + titleLine.length + (titleLine.length ? ',' + titleLine.join(',') : ''));
  lines.push('PRESSTEXT:');
  lines.push('  db ' + pressLine.length + ',' + pressLine.join(','));
  // The jump's height setting, whose pixels the engine rises; 0 leaves the game
  // without a jump.
  lines.push('JUMPSTR: db ' + (jumpOn(project) ? jumpStrength(project) : 0));
  lines.push('JUMPARC: db ' + (arcJump(project) ? 1 : 0));
  // How many frames the hero's death animation plays before it comes back; 0
  // means there is none, and the hero respawns at once.
  const deathFrames = framesIn(playerChar, DEATH).length;
  const deathSteps = deathFrames
    ? Math.min(255, Math.max(30, Math.round(deathFrames * Math.max(1, playerChar.animSpeed || 6) * 2)))
    : 0;
  lines.push('DEATHFR: db ' + deathSteps);
  lines.push('TUNE_ON: db ' + (project.settings.tuneOn ? 1 : 0));
  lines.push('TUNE_LOOP: db ' + (project.tune.loop ? 1 : 0));
  lines.push('TUNELEN: db ' + Math.min(255, notes.length));
  emitBytes('TUNEDATA', tuneBytes);
  lines.push('');
  lines.push('KEYDEFS:');
  keys.forEach((k) => lines.push('  db ' + k.row + ',' + k.mask));
  // Whether the game has an action key at all: the title waits for it, and a
  // game with none waits for any of its keys instead, so a game is never left
  // on its title with nothing to press (see TITLE in js/engine.js).
  lines.push('HASFIRE: db ' + (controls.fire ? 1 : 0));
  lines.push('USEKEMP: db ' + (project.settings.kempston ? 1 : 0));
  // Kempston bits: right 2, left 1, down 8, up 4, fire 16.
  lines.push('KEMPMASK: db ' + (verticalMovement(project) ? 31 : 19));

  /* ------------------------------------------------------ sound effects */
  // Five bytes an effect, in the order the engine asks for them:
  // starting beeper delay (word), delay change a frame (word), and the length in frames.
  lines.push('');
  lines.push('SNDFX:');
  SND_EVENTS.forEach((event) => {
    const sfx = (project.sfx || []).find((s) => s.event === event);
    if (!sfx) { lines.push('  db 0,0,0,0,0'); return; }
    const from = beeperDelay(sfx.from);
    const to = beeperDelay(sfx.to);
    const frames = Math.max(1, Math.min(255, Math.round((sfx.ms || 120) / 20)));
    const step = Math.round((to - from) / frames) & 0xffff;
    lines.push('  db ' + [from & 0xff, (from >> 8) & 0xff, step & 0xff, (step >> 8) & 0xff, frames].join(','));
  });

  // The pictures of a 128 build go in a bank of their own, and they are kept
  // apart from the data here so the source can put them after everything else.
  // Every address the engine keeps — its slots, its buffers, its colours and
  // all of its own numbers — has to be in the page the code sits in: the window
  // at C000 is paged from one bank to another all the time, so a slot or a
  // counter that sat in the window would be read out of whichever bank is
  // paged in at that moment. The level's cells were in the window, so the
  // hero's own x and y were written into the level and read back from it, and
  // the hero stood at nought and the tune's own switch read nought with it:
  // no hero and no tune, on a machine that pages, while the playtest — which
  // has no window at all — ran the same game perfectly. P2END is where the
  // page's own content ends, so the exporter can check the stack has room.
  let pictures = '';
  if (banked) {
    const out = ['', 'P2END:', '  org 49152'];
    out.push('SPRBLOCKS:');
    if (!spriteBytes.length) out.push('  db 0');
    for (let i = 0; i < spriteBytes.length; i += 16) {
      out.push('  db ' + spriteBytes.slice(i, i + 16).join(','));
    }
    pictures = out.join('\n');
  }

  return {
    asm: lines.join('\n'),
    pictures,
    blocks: blocks.length,
    tiles: tiles.length,
    rooms: rooms.length,
    characters: chars.length,
    notes: notes.length,
    // A 128 build carries its levels as a block of their own, for the bank they
    // are loaded into; a 48K build has them in the source, in its own 32K.
    roomBlock: banked ? Uint8Array.from(roomBytes) : null,
    frameBytes: spriteBytes.length,
  };
}

function clampInt(v, lo, hi) {
  const n = Number(v) || 0;
  return Math.max(lo, Math.min(hi, Math.round(n)));
}
