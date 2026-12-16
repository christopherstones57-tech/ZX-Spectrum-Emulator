// The tune debugger: runs the game the engine builds until the music it makes
// in the emulator is the music the forge's playtest plays.
//
// The forge's playtest (js/audio.js of Speccy Forge, playTune) schedules a
// square wave for every note of the tune: a note sounds from the step it is
// written at to the step of the note after it, less the twelve milliseconds
// left between two notes, and never less than fifty milliseconds. The engine in
// the emulator (js/forge/engine.js) drives the speaker through the game's own
// work and through the wait for the next frame, one note at a time, from the
// pairs of half-period steps and frames the project's tune is exported as.
//
// The debugger keeps the machine running until one whole pass of the tune's roll
// is identical in the two: every note at the same step, at the same pitch, for
// the same time. A pass that is not identical is shown note by note, with the
// difference in cents and milliseconds, and the machine is run on for another
// pass. It stops when a pass is identical, or at the time limit below.

import { normalize, TUNE_STEPS } from './forge/model.js';
import { buildEngine } from './forge/engine.js';
import { assemble } from './forge/z80.js';
import { buildShippedGames } from './shipped.js';
import { Machine } from './machine.js';
import { loadSNA, loadZ80 } from './snapshot.js';

const out = document.getElementById('out');
const lines = [];
function say(text = '') {
  lines.push(String(text));
  out.textContent = lines.join('\n');
}

const TSTATES = 3500000;
const SAMPLE_RATE = 48000;
// One machine frame of the 48K: the 69,888 T-states the emulator runs.
const FRAME_T = 69888;
const FRAME_MS = FRAME_T / 3500;
// How much a note may differ and still be the same note: a pitch within a tenth
// of a semitone (ten cents), and a start or a length within a frame.
const PITCH_CENTS = 10;
const TIME_MS = FRAME_MS;
// How long the debugger watches the machine for a pass that is identical, and
// how many frames it runs before it looks again.
const MAX_SECONDS = 8;
const STEP_FRAMES = 25;

function noteHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
function cents(measured, wanted) {
  return 1200 * Math.log2(measured / wanted);
}
function beeperDelay(midi) {
  return Math.max(1, Math.min(65535, Math.round(67307 / Math.max(20, noteHz(midi)) + 0.5)));
}
function describeNote(hz) {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return names[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

// A ROM with no BASIC: its interrupt handler only ticks the frame counter at
// 0x5C78, which is what the game's WAITFRAME waits on. It keeps HL intact.
function stubRom() {
  const rom = new Uint8Array(16384);
  const code = [
    0xe5,                         // push hl
    0x2a, 0x78, 0x5c,             // ld hl,(0x5C78)
    0x23,                         // inc hl
    0x22, 0x78, 0x5c,             // ld (0x5C78),hl
    0xe1,                         // pop hl
    0xfb,                         // ei
    0xed, 0x4d                    // reti
  ];
  rom.set(code, 0x0038);
  return rom;
}

// The tune as the forge's playtest plays it (js/audio.js of Speccy Forge):
// every note sounds from its own step to the next note's step, less the 12 ms
// between two notes and never less than 50 ms. A note written at the same step
// as another is scheduled at the same moment, as playTune schedules it.
function forgeNotes(project) {
  const stepSec = Math.max(0.05, (project.tune.stepMs || 130) / 1000);
  const patternSec = TUNE_STEPS * stepSec;
  const notes = project.tune.notes.slice().sort((a, b) => a.at - b.at);
  return {
    stepSec,
    patternSec,
    notes: notes.map((note, i) => {
      const start = note.at * stepSec;
      const end = i + 1 < notes.length ? notes[i + 1].at * stepSec : patternSec;
      const dur = Math.max(0.05, end - start - 0.012);
      return {
        at: note.at,
        pitch: note.pitch,
        hz: noteHz(note.pitch),
        start,
        end,
        dur,
        gap: Math.max(0, end - start - dur)
      };
    })
  };
}

// What the engine was given for the same tune: the pairs of half-period steps
// and frames as js/forge/engine-data.js writes them, one note after another.
function engineTable(project) {
  const notes = (project.tune.notes || []).slice().sort((a, b) => a.at - b.at);
  const stepMs = project.tune.stepMs || 130;
  const table = [];
  let frame = 0;
  notes.forEach((note, i) => {
    const endAt = i + 1 < notes.length ? notes[i + 1].at : TUNE_STEPS;
    const endFrame = i + 1 < notes.length
      ? Math.max(Math.round((endAt * stepMs) / FRAME_MS), frame + 1)
      : Math.round((TUNE_STEPS * stepMs) / FRAME_MS);
    const frames = Math.max(1, Math.min(255, endFrame - frame));
    const delay = beeperDelay(note.pitch);
    table.push({
      at: note.at,
      pitch: note.pitch,
      hz: noteHz(note.pitch),
      delay,
      frames,
      from: frame,
      half: TSTATES / (2 * delay * 26)
    });
    frame += frames;
  });
  return { notes: table, frames: frame, frameMs: frame * FRAME_MS };
}

// The notes the machine really made, from the notes the engine loaded (TL_READ)
// and the toggles the speaker was driven with: a note starts when the engine
// loads it, and its pitch is what the speaker's half periods say.
function madeNotes(captured, t0, endTs) {
  const toggles = captured.toggles.filter((t) => t.on !== 0 && t.sfx === 0 && t.ts >= t0);
  const noteStarts = captured.notes.filter((n) => n.ts >= t0 && n.ts < endTs);
  const made = [];
  for (let i = 0; i < noteStarts.length; i++) {
    const a = noteStarts[i];
    const b = noteStarts[i + 1] || { ts: endTs };
    const list = [];
    let prev = null;
    for (const t of toggles) {
      if (t.ts < a.ts) continue;
      if (t.ts >= b.ts) break;
      if (prev) {
        const gap = t.ts - prev.ts;
        // A gap across a frame or longer is no half period of the note.
        if (gap >= 100 && gap <= 60000) list.push({ gap, phase: prev.phase, ts: t.ts });
      }
      prev = t;
    }
    let sum = 0;
    for (const h of list) sum += h.gap;
    const meanGap = list.length ? sum / list.length : 0;
    let sd = 0;
    if (list.length) {
      let v = 0;
      for (const h of list) v += (h.gap - meanGap) * (h.gap - meanGap);
      sd = Math.sqrt(v / list.length);
    }
    let low = Infinity;
    let high = 0;
    for (const h of list) {
      if (h.gap < low) low = h.gap;
      if (h.gap > high) high = h.gap;
    }
    made.push({
      at: (a.ts - t0) / TSTATES,
      dur: (b.ts - a.ts) / TSTATES,
      ts: a.ts,
      delay: a.delay,
      frames: a.frames,
      count: list.length,
      meanGap,
      sd,
      low: list.length ? low : 0,
      high,
      hz: meanGap ? TSTATES / (2 * meanGap) : 0,
      gaps: list
    });
  }
  return made;
}

// One note of the machine against one note of the forge: the start, the length
// and the pitch, each with what it was written as.
function compareNote(forge, made, passAt) {
  const startMs = ((made.at - passAt) - forge.start) * 1000;
  const durMs = (made.dur - forge.dur) * 1000;
  const pitch = made.hz ? cents(made.hz, forge.hz) : NaN;
  const same = Math.abs(startMs) <= TIME_MS
    && Math.abs(durMs) <= TIME_MS
    && Math.abs(pitch) <= PITCH_CENTS;
  return { forge, made, startMs, durMs, pitch, same };
}

// One pass of the tune: the forge's notes against the machine's notes from the
// tune's start, note by note in the order they are played.
function comparePass(forge, made, passAt, patternSec) {
  const inPass = made.filter((n) => n.at >= passAt - 0.03 && n.at < passAt + patternSec - 0.003);
  const rows = [];
  const n = Math.max(forge.notes.length, inPass.length);
  for (let i = 0; i < n; i++) {
    const f = forge.notes[i];
    const m = inPass[i];
    if (!f) {
      rows.push({ missing: true, made: m, same: false });
      continue;
    }
    if (!m) {
      rows.push({ missing: true, forge: f, same: false });
      continue;
    }
    rows.push(compareNote(f, m, passAt));
  }
  return { rows, same: rows.length > 0 && rows.every((r) => r.same) };
}

// One note of the comparison as a line of the debugger: where it was written,
// what the machine made of it, and the difference.
function noteLine(row) {
  const f = row.forge;
  if (row.missing && f && !row.made) {
    return '    ' + String(f.at).padStart(2) + ' MIDI ' + f.pitch + ' '
      + describeNote(f.hz) + ' · ' + f.start.toFixed(3) + 's +' + (f.dur * 1000).toFixed(0)
      + 'ms · not played by the machine';
  }
  if (row.missing && !f) {
    const m = row.made;
    return '    ' + '—' + ' · the machine played around ' + describeNote(m.hz)
      + ' (' + m.hz.toFixed(1) + ' Hz) at ' + m.at.toFixed(3) + 's +'
      + (m.dur * 1000).toFixed(0) + 'ms, which is no note of the tune';
  }
  const m = row.made;
  return '    ' + String(f.at).padStart(2) + ' MIDI ' + f.pitch + ' '
    + describeNote(f.hz) + ' ' + f.hz.toFixed(1) + ' Hz · machine '
    + (m.count ? m.hz.toFixed(1) + ' Hz' : 'silent')
    + ' delay ' + m.delay + ' ×' + (m.count || 0)
    + ' · start ' + (row.startMs >= 0 ? '+' : '') + row.startMs.toFixed(1)
    + ' ms, length ' + (row.durMs >= 0 ? '+' : '') + row.durMs.toFixed(1)
    + ' ms, pitch ' + (row.pitch >= 0 ? '+' : '') + row.pitch.toFixed(1)
    + ' cents' + (m.sd ? ', half periods ±' + m.sd.toFixed(0) + ' T' : '')
    + ' · ' + (row.same ? 'same' : 'DIFFERENT');
}

async function run() {
  const project = normalize(await (await fetch('js/forge/chick-in-heaven.json')).json());
  const forge = forgeNotes(project);
  const table = engineTable(project);
  say('TUNE DEBUGGER');
  say('forge playtest: ' + forge.notes.length + ' notes, step ' + project.tune.stepMs
    + ' ms, roll ' + forge.patternSec.toFixed(2) + ' s');
  say('engine table: ' + table.notes.length + ' notes, ' + table.frames
    + ' frames (' + table.frameMs.toFixed(0) + ' ms) a roll');
  say('a pass is identical when every note is within ' + PITCH_CENTS
    + ' cents and ' + TIME_MS.toFixed(1) + ' ms of where and how long it is written');
  say('');

  let b48 = null;
  let b128 = null;
  try {
    b48 = buildEngine(project, { banked: false });
    b48.asm = assemble(b48.source);
  } catch (err) {
    say('the 48K engine did not build: ' + (err && err.message ? err.message : err));
  }
  try {
    b128 = buildEngine(project, { banked: true });
    b128.asm = assemble(b128.source);
  } catch (err) {
    say('the 128K engine did not build: ' + (err && err.message ? err.message : err));
  }
  const files = await buildShippedGames();
  const rom = stubRom();
  const cases = [
    { label: '48K .z80', bits: 48, bytes: files[1].bytes, labels: b48 && b48.asm ? b48.asm.labels : {} },
    { label: '128K .sna', bits: 128, bytes: files[2].bytes, labels: b128 && b128.asm ? b128.asm.labels : {} }
  ];

  const maxFrames = Math.round(MAX_SECONDS * 1000 / FRAME_MS);
  for (const c of cases) {
    say('=== ' + c.label + ' on a ' + c.bits + 'K ===');
    const m = new Machine();
    m.rom48 = rom;
    m.rom128 = rom;
    m.setMachine(c.bits);
    m.sampleRate = SAMPLE_RATE;
    m.tsPerSample = TSTATES / SAMPLE_RATE;
    try {
      if (c.label.includes('.sna')) loadSNA(m, c.bytes);
      else loadZ80(m, c.bytes);
    } catch (err) {
      say('  load failed: ' + (err && err.message ? err.message : err));
      continue;
    }

    // Every note the engine loads, every time the tune is started, and every
    // toggle of the speaker, kept as the machine runs.
    const captured = { notes: [], starts: [], toggles: [] };
    const phases = { phase: 'work' };
    const z80 = m.z80;
    const origStep = z80.step.bind(z80);
    z80.step = () => {
      const pc = z80.pc;
      if (c.labels.SNDWORK != null && pc === c.labels.SNDWORK) phases.phase = 'work';
      else if ((c.labels.SNDPLAY != null && pc === c.labels.SNDPLAY)
        || (c.labels.WAITFRAME != null && pc === c.labels.WAITFRAME)) phases.phase = 'wait';
      if (c.labels.TUNESTART != null && pc === c.labels.TUNESTART) {
        captured.starts.push({ ts: z80.ts, frame: m.frameCount });
      }
      if (c.labels.TL_READ != null && pc === c.labels.TL_READ) {
        const sfx = c.labels.SND_SFX != null ? m.read(c.labels.SND_SFX) : 0;
        if (!sfx) {
          const ptr = c.labels.SND_PTR != null
            ? (m.read(c.labels.SND_PTR) | (m.read(c.labels.SND_PTR + 1) << 8))
            : -1;
          let delay = -1;
          let frames = -1;
          if (ptr >= 0) {
            delay = m.read(ptr) | (m.read(ptr + 1) << 8);
            frames = m.read(ptr + 2);
          }
          captured.notes.push({
            ts: z80.ts,
            frame: m.frameCount,
            delay,
            frames,
            left: c.labels.SND_LEFT != null ? m.read(c.labels.SND_LEFT) : -1
          });
        }
      }
      origStep();
    };
    const origPort = m.writePort.bind(m);
    m.writePort = (port, v) => {
      const before = m.beeper;
      origPort(port, v);
      if (m.beeper !== before) {
        captured.toggles.push({
          ts: m.z80.ts,
          frame: m.frameCount,
          phase: phases.phase,
          delay: c.labels.SND_DELAY != null
            ? m.read(c.labels.SND_DELAY) | (m.read(c.labels.SND_DELAY + 1) << 8) : -1,
          frames: c.labels.SND_FRAMES != null
            ? m.read(c.labels.SND_FRAMES) | (m.read(c.labels.SND_FRAMES + 1) << 8) : -1,
          on: c.labels.SND_ON != null ? m.read(c.labels.SND_ON) : -1,
          sfx: c.labels.SND_SFX != null ? m.read(c.labels.SND_SFX) : -1
        });
      }
    };

    // SPACE is held for the first frames, which presses the title's action.
    let ran = 0;
    let tuneStart = null;
    let lastShowing = 0;
    let identical = false;
    let firstBad = null;
    let pass = -1;
    let checked = 0;
    try {
      while (ran < maxFrames) {
        const until = Math.min(maxFrames, ran + STEP_FRAMES);
        while (ran < until) {
          m.keys[7] = ran < 80 ? 0x01 : 0;
          m.runFrame();
          ran++;
        }
        // The tune is started again when the game begins, which is the second
        // TUNESTART the engine makes: the first is the one at boot, on the
        // game's title.
        const starts = captured.starts.filter((s) => s.ts > 0);
        const t0 = starts.length >= 2 ? starts[1].ts : starts.length ? starts[0].ts : 0;
        if (!t0) continue;
        if (t0 !== tuneStart) {
          tuneStart = t0;
          pass = -1;
          firstBad = null;
        }
        const made = madeNotes(captured, t0, m.z80.ts);
        const played = (m.z80.ts - t0) / TSTATES;
        const passes = Math.floor(played / forge.patternSec);
        for (let k = 0; k <= passes; k++) {
          if (pass >= k) continue;
          const passAt = k * forge.patternSec;
          if ((k + 1) * forge.patternSec > played) continue;
          pass = k;
          const result = comparePass(forge, made, passAt, forge.patternSec);
          checked++;
          if (result.same) identical = true;
          else if (!firstBad) firstBad = { k, result, passAt };
          if (identical) break;
        }
        if (identical) break;
        if (ran - lastShowing >= 100) {
          lastShowing = ran;
          say('  running… ' + ran + ' frames (' + (ran * FRAME_MS / 1000).toFixed(1)
            + ' s), passes checked ' + checked + ', tune ' + played.toFixed(2) + ' s');
        }
      }
    } catch (err) {
      say('  run failed: ' + (err && err.stack ? err.stack : err));
    }
    m.writePort = origPort;
    z80.step = origStep;

    const starts = captured.starts;
    say('  TUNESTART ' + starts.map((s) => 'f' + s.frame + '@' + s.ts).join(' · ')
      + ' · notes started ' + captured.notes.length + ' · toggles ' + captured.toggles.length);

    if (identical) {
      say('  IDENTICAL: a whole pass is the forge\'s playtest after ' + ran + ' frames ('
        + (ran * FRAME_MS / 1000).toFixed(1) + ' s), ' + checked
        + ' pass' + (checked === 1 ? '' : 'es') + ' checked');
    } else if (firstBad) {
      say('  NOT IDENTICAL after ' + ran + ' frames (' + (ran * FRAME_MS / 1000).toFixed(1)
        + ' s), ' + checked + ' pass' + (checked === 1 ? '' : 'es') + ' checked');
      say('  pass ' + firstBad.k + ' at ' + firstBad.passAt.toFixed(2) + ' s:');
      for (const row of firstBad.result.rows) say(noteLine(row));
      // The half periods the machine really played of the first long note and
      // of the first short note, by phase: what the loop between two toggles
      // really costs says whether it is the speaker's own loop or the game's
      // work between them that is counted wrong.
      const t0 = starts.length >= 2 ? starts[1].ts : starts.length ? starts[0].ts : 0;
      const allMade = madeNotes(captured, t0, m.z80.ts);
      for (const at of [1, 12]) {
        const f = forge.notes[at] || forge.notes[0];
        const mrow = allMade.find((n) => Math.abs(n.at - firstBad.passAt - f.start) < 0.0005);
        if (!mrow || !mrow.gaps.length) continue;
        const byPhase = new Map();
        for (const h of mrow.gaps) {
          let row = byPhase.get(h.phase);
          if (!row) { row = { n: 0, sum: 0 }; byPhase.set(h.phase, row); }
          row.n++;
          row.sum += h.gap;
        }
        const parts = [];
        for (const [phase, row] of byPhase) {
          parts.push(phase + ' ' + row.n + ' × ' + (row.sum / row.n).toFixed(0) + ' T');
        }
        say('  half periods of note ' + String(f.at).padStart(2) + ' MIDI ' + f.pitch
          + ' (delay ' + mrow.delay + ', ' + (mrow.delay * 26) + ' T its own): '
          + parts.join(' · ') + ' · first ' + mrow.gaps.slice(0, 16).map((h) =>
            h.gap + (h.phase === 'wait' ? 'w' : '')).join(' '));
        const big = mrow.gaps.map((h, i) => ({ ...h, i }))
          .filter((h) => Math.abs(h.gap - mrow.delay * 26) > 250)
          .slice(0, 20);
        say('  gaps off by over 250 T of note ' + f.at + ' (' + big.length + ' shown): '
          + big.map((h) => h.i + ':' + h.gap + (h.phase === 'wait' ? 'w' : '')
            + '@f' + Math.floor((h.ts - t0) / FRAME_T)).join(' '));
        const toggles = captured.toggles.filter((t) => t.on !== 0 && t.sfx === 0 && t.ts >= t0);
        const notesAll = captured.notes.filter((n) => n.ts >= t0);
        if (notesAll.length > 1) {
          const a = notesAll[1];
          const b = notesAll[2];
          const inside = toggles.filter((t) => t.ts >= a.ts && t.ts < b.ts);
          const g = [];
          for (let i = 1; i < inside.length; i++) g.push({ i, gap: inside[i].ts - inside[i - 1].ts });
          g.sort((x, y) => y.gap - x.gap);
          say('  note 1 TL_READ at f' + a.frame + '@' + (a.ts - t0) + ' t0 · biggest gaps:');
          for (const row of g.slice(0, 4)) {
            const bits = [];
            for (let j = row.i - 2; j <= row.i + 1 && j < inside.length; j++) {
              if (j < 0) continue;
              const t = inside[j];
              const frame = Math.floor((t.ts - t0) / FRAME_T);
              bits.push('[' + j + ' f' + frame + ' t' + ((t.ts - t0) - frame * FRAME_T)
                + (t.phase === 'wait' ? 'w' : '') + ' d' + t.delay + ']');
            }
            say('    gap ' + row.i + ' ' + row.gap + ' T: ' + bits.join(' '));
          }
        }
      }
    } else {
      const t0 = starts.length >= 2 ? starts[1].ts : starts.length ? starts[0].ts : 0;
      say('  NOT IDENTICAL: no whole pass was reached in ' + ran + ' frames ('
        + (ran * FRAME_MS / 1000).toFixed(1) + ' s) — tune starts ' + starts.length
        + ', notes ' + captured.notes.length + ', toggles ' + captured.toggles.length);
      say('  notes the machine made: ' + madeNotes(captured, t0, m.z80.ts).slice(0, 24).map((n) =>
        '@' + n.at.toFixed(2) + ' ' + n.delay + '/' + n.frames + ' ' + n.count + 'hp '
        + (n.hz ? n.hz.toFixed(1) + 'Hz' : 'silent')).join(' | '));
      say('  engine table: ' + table.notes.map((n) =>
        'at' + n.at + ' ' + n.pitch + ' d' + n.delay + ' f' + n.frames).join(' | '));
    }
    say('');
  }
}

run().catch((err) => {
  say('FAILED: ' + (err && err.stack ? err.stack : err));
});
