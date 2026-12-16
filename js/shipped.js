// The game the emulator comes with, built by the game maker's own engine: its
// project (chick-in-heaven.json) is turned into the tape and the two snapshots
// by the same engine that builds them there (js/forge), so the game kept in the
// library is the one the engine makes now.
//
// An export made by an older engine keeps the bugs that engine had: the sprites
// rubbed out at the top of a step and drawn again after the level's work, so
// they were off the picture for a frame at a time, and the tune played in
// slices that were sharper and chopped rather than its notes. The game built
// here is the one the engine makes now, with its picture settled in the top
// border and its tune played whole, at the pitch it was written with.

import { normalize } from './forge/model.js';
import { buildEngine } from './forge/engine.js';
import { assemble } from './forge/z80.js';
import { makeTap } from './forge/tap.js';
import { makeZ80, makeSna128 } from './forge/z80snap.js';

// The game's project, beside the page.
const PROJECT_URL = 'js/forge/chick-in-heaven.json';

// The game's name, which its three files are named after.
const GAME = 'chick-in-heaven';

// The build of the game this code makes: a copy already in the library is
// built again when this changes, since the engine or the project with it did.
// It is kept in the library's own store, so a copy built by the code that is
// running is not built again on every start.
export const SHIPPED_BUILD = 5;

// The three files the game is kept as in the library: its tape, which a 48K
// loads, and its two snapshots, for a 48K and a 128K, which start at once.
export const SHIPPED_NAMES = [GAME + '.tap', GAME + '.z80', GAME + '.sna'];

// The stack of a 48K build sits at 0xFF00 and grows down over the tables above
// the code, so a build that reaches past 65000 has no room for its own sound.
const STACK_48K = 65000;
// A 128K build keeps its stack at the top of the page the code sits in, past
// its tables, so the page must end by there.
const STACK_128K = 0xbf00;

// A project's build: the engine's source assembled for the machine, and the
// data the source was built from.
function buildProject(project, banked) {
  const built = buildEngine(project, { banked });
  const problems = (built.report && built.report.errors) || [];
  if (problems.length) throw new Error(problems[0]);
  const result = assemble(built.source);
  const errors = (result && result.errors) || [];
  if (errors.length) throw new Error(errors[0]);
  return { built, result };
}

let builtPromise = null;

/** The game's three files, built once for this page: a promise of them. */
export function buildShippedGames() {
  if (!builtPromise) builtPromise = build();
  return builtPromise;
}

async function build() {
  const res = await fetch(PROJECT_URL);
  if (!res.ok) throw new Error('The game\'s project is not beside the page');
  const project = normalize(await res.json());

  // A 48K build is the tape and its snapshot, and a 128K build its own: the
  // game's pictures are paged in for the drawing and its levels for the level,
  // so the 128K snapshot carries both in banks of their own (see js/forge).
  const p48 = buildProject(project, false);
  const p128 = buildProject(project, true);

  if (p48.result.end > STACK_48K) {
    throw new Error('The game ends at ' + p48.result.end + ', past the stack at ' + STACK_48K);
  }
  const pageEnd = p128.result.labels && p128.result.labels.P2END;
  if (pageEnd != null && pageEnd > STACK_128K) {
    throw new Error('The game\'s code and tables end at ' + pageEnd + ', past the stack at ' + STACK_128K);
  }

  const code = p48.result.bytes;
  const org = p48.result.org;
  const frames = p128.result.bytes.subarray(0x4000);
  if (frames.length > 0x4000) throw new Error('The pictures do not fit a bank of the 128K');

  return [
    {
      name: SHIPPED_NAMES[0],
      bytes: makeTap({ code, org, name: 'GAME' })
    },
    {
      name: SHIPPED_NAMES[1],
      bytes: makeZ80({ code, org, kempston: project.settings.kempston !== false })
    },
    {
      name: SHIPPED_NAMES[2],
      bytes: makeSna128({
        code: p128.result.bytes.subarray(0, 0x4000),
        org: p128.result.org,
        frames,
        rooms: p128.built.data.roomBlock || new Uint8Array(0)
      })
    }
  ];
}
