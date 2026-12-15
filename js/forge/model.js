// Project data model for Speccy Forge.
// A project is plain JSON so it can be saved, exported and re-imported.

export const NORMAL = ['#000000', '#0000d7', '#d70000', '#d700d7', '#00d700', '#00d7d7', '#d7d700', '#d7d7d7'];
export const BRIGHT = ['#000000', '#0000ff', '#ff0000', '#ff00ff', '#00ff00', '#00ffff', '#ffff00', '#ffffff'];
export const PALETTE_NAMES = ['black', 'blue', 'red', 'magenta', 'green', 'cyan', 'yellow', 'white'];

export const ROOM_COLS = 32;
export const ROOM_ROWS = 24;
export const SCREEN_W = 256;
export const SCREEN_H = 192;

export const DIRECTIONS = ['right', 'left', 'up', 'down'];
/** The hero's standing-still animation, kept apart from the four directions. */
export const IDLE = 'idle';
/** The hero's losing-a-life animation, played before it comes back. */
export const DEATH = 'death';
export const DIR_LABEL = { right: 'Right', left: 'Left', up: 'Up', down: 'Down', idle: 'Idle', death: 'Death' };
export const DIR_BIT = { right: 1, left: 2, up: 4, down: 8 };

export const TILE_FLAGS = [
  { key: 'solid', label: 'Solid', hint: 'Blocks movement' },
  { key: 'deadly', label: 'Deadly', hint: 'Loses a life' },
  { key: 'collect', label: 'Pickup', hint: 'Scores and disappears' },
  { key: 'goal', label: 'Goal', hint: 'Finishes the game' },
  { key: 'item', label: 'Item (key)', hint: 'Carried when touched, and swapped for the key you already hold' },
  { key: 'door', label: 'Door', hint: 'Opens to the key of its own colour, which it uses up' },
];

/**
 * The four colours a key and its door can be. A block that is a key or a door
 * carries one of these, and the key of a colour opens the door of it.
 */
export const ITEM_KINDS = [
  { key: 'red', label: 'Red', ink: 2 },
  { key: 'yellow', label: 'Yellow', ink: 6 },
  { key: 'green', label: 'Green', ink: 4 },
  { key: 'blue', label: 'Blue', ink: 1 },
];

/** The colour of a key or a door, as the number the exported game reads. */
export function itemKindIndex(key) {
  const at = ITEM_KINDS.findIndex((k) => k.key === key);
  return at < 0 ? 0 : at;
}

/** A colour read back from a saved project, or the first one it does not know. */
export function itemKindKey(key) {
  return ITEM_KINDS.some((k) => k.key === key) ? key : ITEM_KINDS[0].key;
}

export const BEHAVIOURS = [
  { key: 'patrolH', label: 'Patrol left / right' },
  { key: 'patrolV', label: 'Patrol up / down' },
  { key: 'hop', label: 'Hop left / right in an arc' },
  { key: 'chase', label: 'Follow the player' },
  { key: 'static', label: 'Stand still' },
];

export const SFX_EVENTS = [
  { key: 'collect', label: 'Pick up' },
  { key: 'hit', label: 'Hit / lose a life' },
  { key: 'goal', label: 'Reach the goal' },
  { key: 'step', label: 'Change room' },
];

/**
 * Steps in the tune: the beeper plays one voice, so each step is one note. The
 * roll is 32 steps long, so a melody of 32 notes fits before it repeats.
 */
export const TUNE_STEPS = 32;
export const TUNE_PITCH_LOW = 60;   // C4
export const TUNE_PITCH_HIGH = 84;  // C6
export const TUNE_ROWS = TUNE_PITCH_HIGH - TUNE_PITCH_LOW + 1;
export const DEFAULT_STEP_MS = 130;

// 48K limits, enforced softly by the exporter's report. A 128K build keeps its
// levels and its pictures in two of the 128's own banks, so it fits more of both
// than a 48K build, which shares its one 32K between them and the code.
export const LIMITS = {
  rooms: 8,
  rooms128: 18,
  spriteBlocks: 24,
  spriteBlocks128: 40,
  tiles: 48,
  characters: 9,
  enemiesPerRoom: 8,
};

export function uid(prefix) {
  return prefix + '_' + Math.random().toString(36).slice(2, 9);
}

export function colorOf(ink, bright) {
  return (bright ? BRIGHT : NORMAL)[ink & 7];
}

export function attrByte(ink, paper, bright) {
  return (ink & 7) | ((paper & 7) << 3) | (bright ? 0x40 : 0);
}

export function clamp(v, lo, hi) {
  return v < lo ? lo : v > hi ? hi : v;
}

/* ------------------------------------------------------------------ sprites */

const PIXELS_WANTED = new Set(['#', 'x', 'X', '1', '*']);

export function makeSprite(name, size, rows, opts = {}) {
  const px = new Array(size * size).fill(0);
  if (rows) {
    rows.slice(0, size).forEach((row, y) => {
      for (let x = 0; x < Math.min(size, row.length); x++) {
        px[y * size + x] = PIXELS_WANTED.has(row[x]) ? 1 : 0;
      }
    });
  }
  return {
    id: opts.id || uid('spr'),
    name,
    size,
    px,
    ink: opts.ink != null ? opts.ink : 6,
    bright: opts.bright != null ? opts.bright : true,
    paper: opts.paper != null ? opts.paper : 0,
  };
}

export function blankSprite(name, size = 16, opts = {}) {
  return makeSprite(name, size, null, opts);
}

export function cloneSprite(sprite, name) {
  return { ...sprite, id: uid('spr'), name: name || sprite.name + ' copy', px: sprite.px.slice() };
}

export function flipSprite(sprite, axis = 'h') {
  const s = sprite.size;
  const out = sprite.px.slice();
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const sx = axis === 'h' ? s - 1 - x : x;
      const sy = axis === 'h' ? y : s - 1 - y;
      out[y * s + x] = sprite.px[sy * s + sx];
    }
  }
  return out;
}

export function shiftedSprite(sprite, dx, dy) {
  const s = sprite.size;
  const out = new Array(s * s).fill(0);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      const sx = x - dx;
      const sy = y - dy;
      if (sx >= 0 && sx < s && sy >= 0 && sy < s) out[y * s + x] = sprite.px[sy * s + sx];
    }
  }
  return out;
}

/** Paint a sprite into an ImageData-like RGBA buffer (used by thumbnails). */
export function spriteToImageData(sprite, scale = 1, background = '#000000', transparent = false) {
  const s = sprite.size;
  const w = s * scale;
  const tmp = document.createElement('canvas');
  tmp.width = w;
  tmp.height = w;
  const ctx = tmp.getContext('2d');
  ctx.fillStyle = transparent ? 'rgba(0,0,0,0)' : background;
  if (!transparent) ctx.fillRect(0, 0, w, w);
  ctx.fillStyle = colorOf(sprite.ink, sprite.bright);
  for (let y = 0; y < s; y++) {
    for (let x = 0; x < s; x++) {
      if (sprite.px[y * s + x]) ctx.fillRect(x * scale, y * scale, scale, scale);
    }
  }
  return tmp;
}

/* ------------------------------------------------------------------ project */

/**
 * A new game: an empty project. It holds no pictures and no melody at all, just
 * one empty room and one hero with no frames yet, so the demo's crab, wall and
 * tune are never in a game of your own: the hero is drawn in the Sprites tab,
 * its walk animation built in the Player tab, the blocks drawn for the Levels
 * tab, and the tune written note by note in the Tune tab. The four sound
 * effects the engine plays for a pickup, a hit, the goal and a change of room
 * are there to start with, since every game has those four moments.
 */
export function newProject(name = 'My Spectrum Game') {
  return normalize({
    name,
    version: 1,
    createdAt: Date.now(),
    sprites: [],
    tiles: [],
    // The hero is a character with no pictures yet, and the room is empty: no
    // border, no platform and nothing placed in it.
    characters: [{ id: uid('char'), name: 'Player', role: 'player', speed: 2, lives: 3, animSpeed: 6, behaviour: 'patrolH', range: 64 }],
    rooms: [makeRoom('Room 1')],
    tune: emptyTune(),
    sfx: defaultSfx(),
    settings: {
      startRoom: 0,
      lives: 3,
      tuneOn: true,
      title: name,
      controls: { ...DEFAULT_CONTROLS },
      kempston: true,
      showPad: true,
    },
  });
}

export function makeRoom(name) {
  return {
    id: uid('room'),
    name,
    cells: new Array(ROOM_COLS * ROOM_ROWS).fill(0),
    objects: [],
    links: { left: -1, right: -1, up: -1, down: -1 },
  };
}

export const DEFAULT_CONTROLS = {
  left: 'KeyO',
  right: 'KeyP',
  up: 'KeyQ',
  down: 'KeyA',
  fire: 'Space',
};

/** True when the hero walks up and down as well as left and right. */
export function verticalMovement(p) {
  const controls = (p.settings && p.settings.controls) || {};
  return !!(controls.up || controls.down);
}

/**
 * Turn the up and down controls on or off by removing their keys: a platform
 * game only needs left, right and fire, and with up and down gone the hero can
 * never turn to a direction it has no pictures for.
 */
export function setVerticalMovement(p, on) {
  p.settings = p.settings || {};
  const controls = { ...DEFAULT_CONTROLS, ...(p.settings.controls || {}) };
  controls.up = on ? controls.up || DEFAULT_CONTROLS.up : null;
  controls.down = on ? controls.down || DEFAULT_CONTROLS.down : null;
  p.settings.controls = controls;
}

/**
 * True when the action button jumps the hero and gravity brings it back down.
 * Only a game without up and down controls can jump: a top-down game walks in
 * every direction instead.
 */
export function jumpOn(p) {
  return !verticalMovement(p) && (!p.settings || p.settings.jump !== false);
}

/**
 * The jump's height as it is set, 2 to 12: the hero rises that setting's own
 * pixels, v(v+1)/2 of them, four pixels a frame at a time — the fastest a fall
 * is — so it comes down at the speed it went up.
 */
export function jumpStrength(p) {
  const n = Number(p.settings && p.settings.jumpHeight);
  return clamp(Number.isFinite(n) && n > 0 ? n : 5, 2, 12);
}

/** The pixels the hero rises in a jump: the setting v gives v(v+1)/2 of them. */
export function jumpPixels(p) {
  const v = jumpStrength(p);
  return (v * (v + 1)) / 2;
}

/**
 * True when the jump is an arc: the hero keeps going the way it faces while it
 * is in the air, so the action button alone takes it over a gap.
 */
export function arcJump(p) {
  return jumpOn(p) && !!p.settings && p.settings.jumpArc === true;
}

/** Remove a level block and keep every room's cell references correct. */
export function removeTile(p, tileId) {
  const idx = p.tiles.findIndex((t) => t.id === tileId);
  if (idx < 0) return;
  p.tiles.splice(idx, 1);
  p.rooms.forEach((r) => {
    r.cells = r.cells.map((v) => {
      if (!v) return 0;
      const oldIdx = v - 1;
      if (oldIdx === idx) return 0;
      return oldIdx > idx ? oldIdx : oldIdx + 1;
    });
  });
}

/** Delete a sprite, its level blocks and any animation frames that used it. */
export function deleteSpriteFromProject(p, spriteId) {
  p.characters.forEach((c) => {
    Object.keys(c.anims).forEach((dir) => {
      c.anims[dir].frames = c.anims[dir].frames.filter((id) => id !== spriteId);
    });
  });
  const removed = new Set();
  p.tiles.forEach((t, i) => { if (t.spriteId === spriteId) removed.add(i); });
  p.tiles = p.tiles.filter((t) => t.spriteId !== spriteId);
  p.rooms.forEach((r) => {
    r.cells = r.cells.map((v) => {
      if (!v) return 0;
      const oldIdx = v - 1;
      if (removed.has(oldIdx)) return 0;
      let shift = 0;
      removed.forEach((i) => { if (i < oldIdx) shift++; });
      return oldIdx - shift + 1;
    });
  });
  p.sprites = p.sprites.filter((s) => s.id !== spriteId);
}

export function duplicateRoom(p, room) {
  const copy = {
    id: uid('room'),
    name: room.name + ' copy',
    cells: room.cells.slice(),
    objects: room.objects.map((o) => ({ ...o })),
    links: { left: -1, right: -1, up: -1, down: -1 },
  };
  p.rooms.push(copy);
  return copy;
}

export function removeRoom(p, roomId) {
  const idx = p.rooms.findIndex((r) => r.id === roomId);
  if (idx < 0 || p.rooms.length <= 1) return false;
  p.rooms.splice(idx, 1);
  p.rooms.forEach((r) => {
    Object.keys(r.links).forEach((dir) => {
      const target = r.links[dir];
      if (target === idx) r.links[dir] = -1;
      else if (target > idx) r.links[dir] = target - 1;
    });
  });
  if (p.settings.startRoom === idx) p.settings.startRoom = 0;
  else if (p.settings.startRoom > idx) p.settings.startRoom -= 1;
  return true;
}

/**
 * A tune with no notes in it. A new game has no melody of its own until one is
 * written, so the demo's tune is never carried into it; the tempo and the loop
 * are there for the notes that come.
 */
export function emptyTune() {
  return { stepMs: DEFAULT_STEP_MS, loop: true, notes: [] };
}

export function defaultSfx() {
  return [
    { id: uid('sfx'), name: 'Pick up', event: 'collect', wave: 'square', from: 84, to: 96, ms: 90 },
    { id: uid('sfx'), name: 'Hit', event: 'hit', wave: 'noise', from: 60, to: 40, ms: 240 },
    { id: uid('sfx'), name: 'Goal', event: 'goal', wave: 'square', from: 72, to: 88, ms: 420 },
    { id: uid('sfx'), name: 'Room change', event: 'step', wave: 'square', from: 60, to: 67, ms: 70 },
  ];
}

/* ------------------------------------------------------------------ accessors */

export const player = (p) => p.characters.find((c) => c.role === 'player') || p.characters[0];
export const enemies = (p) => p.characters.filter((c) => c.role === 'enemy');

export function spriteById(p, id) {
  return p.sprites.find((s) => s.id === id) || null;
}

export function characterById(p, id) {
  return p.characters.find((c) => c.id === id) || null;
}

export function roomTiles(p, room) {
  return room.cells.map((v) => (v > 0 ? p.tiles[v - 1] || null : null));
}

export function tileCellsIn(room, tileIndex) {
  const out = [];
  const wanted = tileIndex + 1;
  for (let i = 0; i < room.cells.length; i++) if (room.cells[i] === wanted) out.push(i);
  return out;
}

export function roomObjects(room, type) {
  return room.objects.filter((o) => o.type === type);
}

export function startObject(room) {
  return room.objects.find((o) => o.type === 'start') || { type: 'start', x: 32, y: 160 };
}

/** Sprite frames for one direction of a character, as sprite objects. */
export function framesFor(p, character, dir) {
  const anim = character.anims && character.anims[dir];
  if (!anim) return [];
  return anim.frames.map((id) => spriteById(p, id)).filter(Boolean);
}

export function animFor(character, dir) {
  return character.anims[dir] || { frames: [] };
}

/* ------------------------------------------------------------------ normalise */

export function normalize(raw) {
  const p = { ...raw };
  p.name = p.name || 'Untitled Game';
  p.version = p.version || 1;
  p.sprites = Array.isArray(p.sprites) ? p.sprites : [];
  p.sprites.forEach((s) => {
    s.size = s.size === 8 ? 8 : 16;
    if (!Array.isArray(s.px) || s.px.length !== s.size * s.size) {
      const px = new Array(s.size * s.size).fill(0);
      (s.px || []).slice(0, px.length).forEach((v, i) => { px[i] = v ? 1 : 0; });
      s.px = px;
    }
    s.ink = clamp(s.ink == null ? 6 : s.ink, 0, 7);
    s.paper = clamp(s.paper == null ? 0 : s.paper, 0, 7);
    s.bright = !!s.bright;
  });
  p.tiles = Array.isArray(p.tiles) ? p.tiles : [];
  p.tiles.forEach((t) => {
    t.solid = !!t.solid; t.deadly = !!t.deadly;
    t.collect = !!t.collect; t.goal = !!t.goal;
    // A key you carry and the door it opens: a block that is either is walked
    // into rather than stood on, so it is never solid, and a solid block that is
    // one would never be reached at all.
    t.item = !!t.item; t.door = !!t.door;
    t.itemKind = itemKindKey(t.itemKind);
    t.doorKind = itemKindKey(t.doorKind);
    if (t.item || t.door) t.solid = false;
  });
  p.characters = Array.isArray(p.characters) ? p.characters : [];
  p.characters.forEach((c) => {
    c.role = c.role === 'player' ? 'player' : 'enemy';
    c.speed = clamp(Number(c.speed) || 2, 1, 4);
    c.animSpeed = clamp(Number(c.animSpeed) || 6, 1, 20);
    c.behaviour = c.behaviour || 'patrolH';
    c.range = clamp(Number(c.range) || 64, 8, 200);
    c.anims = c.anims || {};
    DIRECTIONS.forEach((d) => {
      if (!c.anims[d]) c.anims[d] = { frames: [] };
      if (!Array.isArray(c.anims[d].frames)) c.anims[d].frames = [];
    });
    // The idle animation is the hero standing still, and the death animation
    // plays when it loses a life.
    [IDLE, DEATH].forEach((extra) => {
      if (!c.anims[extra]) c.anims[extra] = { frames: [] };
      if (!Array.isArray(c.anims[extra].frames)) c.anims[extra].frames = [];
    });
  });
  if (!p.characters.some((c) => c.role === 'player')) {
    if (p.characters.length) p.characters[0].role = 'player';
  }
  p.rooms = Array.isArray(p.rooms) && p.rooms.length ? p.rooms : [makeRoom('Room 1')];
  p.rooms.forEach((r) => {
    if (!Array.isArray(r.cells) || r.cells.length !== ROOM_COLS * ROOM_ROWS) {
      const cells = new Array(ROOM_COLS * ROOM_ROWS).fill(0);
      (r.cells || []).slice(0, cells.length).forEach((v, i) => { cells[i] = v | 0; });
      r.cells = cells;
    }
    r.objects = Array.isArray(r.objects) ? r.objects : [];
    r.links = r.links || { left: -1, right: -1, up: -1, down: -1 };
    r.id = r.id || uid('room');
    r.name = r.name || 'Room';
  });
  // A project with no tune at all starts with an empty one rather than the
  // demo's melody, so a melody is only ever one that was written.
  p.tune = p.tune && Array.isArray(p.tune.notes) ? p.tune : emptyTune();
  p.tune.stepMs = clamp(Number(p.tune.stepMs) || DEFAULT_STEP_MS, 60, 400);
  p.tune.loop = p.tune.loop !== false;
  p.sfx = Array.isArray(p.sfx) && p.sfx.length ? p.sfx : defaultSfx();
  p.settings = p.settings || {};
  p.settings.lives = clamp(Number(p.settings.lives) || 3, 1, 9);
  p.settings.startRoom = clamp(Number(p.settings.startRoom) || 0, 0, p.rooms.length - 1);
  p.settings.tuneOn = p.settings.tuneOn !== false;
  p.settings.controls = { ...DEFAULT_CONTROLS, ...(p.settings.controls || {}) };
  p.settings.kempston = p.settings.kempston !== false;
  p.settings.showPad = p.settings.showPad !== false;
  p.settings.jump = p.settings.jump !== false;
  p.settings.jumpHeight = clamp(Number(p.settings.jumpHeight) || 5, 2, 12);
  p.settings.jumpArc = !!p.settings.jumpArc;
  return p;
}
