// A reading of the game's sound and picture: the tune the playtest plays
// (the project's own notes, as js/audio.js of Speccy Forge schedules them)
// beside what the same game makes inside the emulator, and where the
// emulator writes the picture while the raster is on it.

import { normalize, TUNE_STEPS } from './forge/model.js';
import { buildEngine } from './forge/engine.js';
import { assemble } from './forge/z80.js';
import { buildShippedGames, SHIPPED_NAMES } from './shipped.js';
import { Machine } from './machine.js';
import { loadSNA, loadZ80 } from './snapshot.js';

const out = document.getElementById('out');
const lines = [];
function say(text = '') {
  lines.push(String(text));
  out.textContent = lines.join('\n');
}

const TSTATES = 3500000;
const LINE_TSTATES = 224;
const PAPER_TOP = 64;
const PAPER_BOTTOM = PAPER_TOP + 192;
const SAMPLE_RATE = 48000;

function noteHz(midi) {
  return 440 * Math.pow(2, (midi - 69) / 12);
}
function cents(measured, wanted) {
  return 1200 * Math.log2(measured / wanted);
}
function beeperDelay(midi) {
  return Math.max(1, Math.min(65535, Math.round(67307 / Math.max(20, noteHz(midi)))));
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

// The notes of the forge playtest: each note sounds from its own step to the
// next note's step (or the end of the pattern), as playTune schedules it.
function forgeNotes(project) {
  const stepSec = Math.max(0.05, (project.tune.stepMs || 130) / 1000);
  const patternSec = TUNE_STEPS * stepSec;
  const notes = project.tune.notes.slice().sort((a, b) => a.at - b.at);
  return notes.map((note, i) => {
    const start = note.at * stepSec;
    const end = i + 1 < notes.length ? notes[i + 1].at * stepSec : patternSec;
    return {
      at: note.at,
      pitch: note.pitch,
      hz: noteHz(note.pitch),
      start,
      end,
      dur: Math.max(0.05, end - start - 0.012)
    };
  });
}

// The tune's notes as the engine's TUNEDATA plays them, one after the other.
function engineNotes(project) {
  const stepMs = project.tune.stepMs || 130;
  const notes = project.tune.notes.slice().sort((a, b) => a.at - b.at);
  const out = [];
  let frame = 0;
  notes.forEach((note, i) => {
    const nextAt = i + 1 < notes.length ? notes[i + 1].at : TUNE_STEPS;
    const frames = Math.max(1, Math.min(255, Math.round(((nextAt - note.at) * stepMs) / 20)));
    const delay = beeperDelay(note.pitch);
    out.push({ pitch: note.pitch, hz: noteHz(note.pitch), delay, frames, from: frame });
    frame += frames;
  });
  return { notes: out, frames: frame };
}

// Find the notes a beeper waveform passes through: the beeper half-periods
// between toggles while the tune owns the speaker (no effect).
function readBeeper(machine, labels, framesWanted) {
  const toggles = [];
  const visibleWrites = { frames: 0, bytes: 0, maxT: 0, topBytes: 0, ranges: new Map() };
  let frameVisible = 0;
  let frameTop = 0;
  let frameRef = 0;

  const origWrite = machine.write.bind(machine);
  machine.write = (addr, v) => {
    origWrite(addr, v);
    if (addr >= 0x4000 && addr < 0x5b00) {
      const t = machine.z80.ts - machine.frameStartTs;
      if (t >= PAPER_TOP * LINE_TSTATES && t < PAPER_BOTTOM * LINE_TSTATES) {
        frameVisible++;
        if (t > visibleWrites.maxT) visibleWrites.maxT = t;
        const page = addr >> 12;
        visibleWrites.ranges.set(page, (visibleWrites.ranges.get(page) || 0) + 1);
      } else if (t < PAPER_TOP * LINE_TSTATES) {
        frameTop++;
      }
      if (trace.labelNow) trace.labelWrites.set(trace.labelNow, (trace.labelWrites.get(trace.labelNow) || 0) + 1);
    }
  };

  const origPort = machine.writePort.bind(machine);
  machine.writePort = (port, v) => {
    const before = machine.beeper;
    origPort(port, v);
    if (machine.beeper !== before) {
      toggles.push({
        ts: machine.z80.ts,
        frame: machine.frameCount,
        t: machine.z80.ts - machine.frameStartTs,
        phase: trace.phase,
        sndOn: labels.SND_ON != null ? machine.read(labels.SND_ON) : -1,
        sndSfx: labels.SND_SFX != null ? machine.read(labels.SND_SFX) : -1,
        delay: labels.SND_DELAY != null
          ? machine.read(labels.SND_DELAY) | (machine.read(labels.SND_DELAY + 1) << 8) : -1,
        frames: labels.SND_FRAMES != null
          ? machine.read(labels.SND_FRAMES) | (machine.read(labels.SND_FRAMES + 1) << 8) : -1
      });
    }
  };

  // Per-frame trace of the engine's own work: how long MAIN takes before
  // WAITFRAME, what its SNDWORK calls claim for it, and where a toggle falls.
  const trace = {
    inWait: false, mainTs: 0, mainRead: false, calls: 0, claimed: 0,
    phase: 'work',
    frames: [], toggleWork: [], toggleWait: [],
    labelTimes: new Map(), labelWrites: new Map(), top: null,
    callers: new Map(),
    errors: new Map(),
    lastCallTs: 0,
    labelList: Object.keys(labels)
      .map((name) => ({ name, addr: labels[name] }))
      .filter((l) => typeof l.addr === 'number')
      .sort((a, b) => a.addr - b.addr),
    labelNow: '',
    labelBeforeTs: 0
  };
  function labelAt(pc) {
    const list = trace.labelList;
    let lo = 0;
    let hi = list.length - 1;
    let found = null;
    while (lo <= hi) {
      const mid = (lo + hi) >> 1;
      if (list[mid].addr <= pc) { found = list[mid]; lo = mid + 1; }
      else hi = mid - 1;
    }
    return found ? found.name : '';
  }
  const z80 = machine.z80;
  const origStep = z80.step.bind(z80);
  z80.step = () => {
    const pc = z80.pc;
    if (labels.SNDWORK != null && pc === labels.SNDWORK) trace.phase = 'work';
    else if ((labels.SNDPLAY != null && pc === labels.SNDPLAY)
      || (labels.WAITFRAME != null && pc === labels.WAITFRAME)) trace.phase = 'wait';
    if ((labels.MAIN != null && pc === labels.MAIN) || (labels.WAITFRAME != null && pc === labels.WAITFRAME)) {
      if (trace.inWait && labels.MAIN != null && pc === labels.MAIN) {
        // Nothing here: the frame's own work is measured from MAIN to WAITFRAME.
      }
      if (labels.MAIN != null && pc === labels.MAIN) {
        if (trace.mainRead) {
          trace.frames.push({
            frame: machine.frameCount,
            work: trace.waitTs - trace.mainTs,
            wait: z80.ts - trace.waitTs,
            calls: trace.calls,
            claimed: trace.claimed
          });
          if (trace.frames.length >= 260) trace.frames.shift();
        }
        trace.mainRead = true;
        trace.inWait = false;
        trace.mainTs = z80.ts;
        trace.calls = 0;
        trace.claimed = 0;
        trace.lastCallTs = 0;
        trace.labelTimes = new Map();
        trace.labelWrites = new Map();
      } else if (labels.WAITFRAME != null && pc === labels.WAITFRAME && !trace.inWait) {
        trace.inWait = true;
        trace.waitTs = z80.ts;
        // The labels of one steady frame's work, by the T-states spent in each.
        if (machine.frameCount >= 150 && machine.frameCount <= 152) {
          const rows = [];
          for (const [name, ts] of trace.labelTimes) rows.push({ name, ts, writes: trace.labelWrites.get(name) || 0 });
          rows.sort((a, b) => b.ts - a.ts);
          trace.top = rows.slice(0, 16);
        }
      }
    } else if (labels.SNDWORK != null && pc === labels.SNDWORK) {
      trace.calls++;
      trace.claimed += z80.a;
      const sp = z80.sp;
      const ret = machine.read(sp) | (machine.read((sp + 1) & 0xffff) << 8);
      const caller = labelAt(ret);
      const row = trace.callers.get(caller) || { n: 0, a: 0 };
      row.n++;
      row.a += z80.a;
      trace.callers.set(caller, row);
      // The actual time since the last SNDWORK entry, against the steps the
      // caller claimed for it: the error is what a note's half period picks up
      // at every call.
      if (trace.lastCallTs) {
        const actual = z80.ts - trace.lastCallTs;
        const claim = z80.a * 26;
        const err = actual - claim;
        const e = trace.errors.get(caller) || { n: 0, sum: 0, sum2: 0, min: 0, max: 0 };
        if (e.n === 0) { e.min = err; e.max = err; }
        else {
          if (err < e.min) e.min = err;
          if (err > e.max) e.max = err;
        }
        e.n++;
        e.sum += err;
        e.sum2 += err * err;
        trace.errors.set(caller, e);
      }
      trace.lastCallTs = z80.ts;
    }
    const before = z80.ts;
    const label = trace.labelNow = labelAt(pc);
    const prevLabelTs = trace.labelBeforeTs;
    origStep();
    if (label && before > 0) {
      // Attribute the instruction's time to the label it belongs to.
      const delta = z80.ts - before;
      if (trace.labelTimes) trace.labelTimes.set(label, (trace.labelTimes.get(label) || 0) + delta);
    }
    trace.labelBeforeTs = z80.ts;
  };
  trace.inWait = false;

  const raw = [];
  machine.onSample = (s) => raw.push(s);

  const originalFrame = machine.runFrame.bind(machine);
  machine.runFrame = () => {
    frameVisible = 0;
    frameTop = 0;
    frameRef = machine.frameCount;
    originalFrame();
    if (frameVisible) {
      visibleWrites.frames++;
      visibleWrites.bytes += frameVisible;
      if (frameRef < 3) {
        visibleWrites.first = visibleWrites.first || [];
        visibleWrites.first.push({ frame: frameRef, bytes: frameVisible, top: frameTop });
      }
      if (visibleWrites.frames <= 20) {
        visibleWrites.sample = visibleWrites.sample || [];
        visibleWrites.sample.push('f' + frameRef + ':' + frameVisible + 'B@' + Math.round(machine.z80.ts - machine.frameStartTs));
      }
    }
    visibleWrites.topBytes += frameTop;
  };

  // The game opens on its title and waits there for the action button: the
  // button is held for the first frame or two, as a player's press starts the
  // game, and its tune is played from there.
  for (let i = 0; i < framesWanted; i++) {
    // SPACE, held until the title has been left and the room drawn: the first
    // frames are spent drawing the room, so a press of two frames never
    // reaches the title's own scan and the game stays on its title.
    machine.keys[7] = i < 80 ? 0x01 : 0;
    machine.runFrame();
  }
  machine.write = origWrite;
  machine.writePort = origPort;
  machine.runFrame = originalFrame;
  machine.onSample = null;
  return { toggles, raw, visibleWrites, trace };
}

function cardFilter(raw) {
  const dc = { x: 0, y: 0 };
  let lp = 0;
  let lp2 = 0;
  const cut = 1 - Math.exp(-2 * Math.PI * 2600 / SAMPLE_RATE);
  const res = new Float32Array(raw.length);
  for (let i = 0; i < raw.length; i++) {
    const x = raw[i];
    const y = x - dc.x + 0.995 * dc.y;
    dc.x = x;
    dc.y = y;
    lp += (y - lp) * cut;
    lp2 += (lp - lp2) * cut;
    res[i] = lp2 * 0.25;
  }
  return res;
}

function rms(list) {
  let sum = 0;
  for (let i = 0; i < list.length; i++) sum += list[i] * list[i];
  return Math.sqrt(sum / Math.max(1, list.length));
}

// Half-periods of the card's own output, from its upward zero crossings.
function zeroCrossings(samples) {
  const rises = [];
  let prev = samples[0] || 0;
  for (let i = 1; i < samples.length; i++) {
    const v = samples[i];
    if (prev < 0 && v >= 0) rises.push(i);
    prev = v;
  }
  const out = [];
  for (let i = 1; i < rises.length; i++) {
    const gap = rises[i] - rises[i - 1];
    if (gap >= 2 && gap <= 2000) {
      out.push({
        at: rises[i] / SAMPLE_RATE,
        hz: SAMPLE_RATE / gap,
        gap
      });
    }
  }
  return out;
}

function describeNote(hz) {
  const names = ['C', 'C#', 'D', 'D#', 'E', 'F', 'F#', 'G', 'G#', 'A', 'A#', 'B'];
  const midi = Math.round(69 + 12 * Math.log2(hz / 440));
  return names[((midi % 12) + 12) % 12] + (Math.floor(midi / 12) - 1);
}

async function run() {
  const project = normalize(await (await fetch('js/forge/chick-in-heaven.json')).json());

  // --- the build sizes ---
  say('BUILD');
  let b48 = null;
  let b128 = null;
  try {
    b48 = buildEngine(project, { banked: false });
    const a48 = assemble(b48.source);
    b48.asm = a48;
    say('  48K: ' + a48.bytes.length + ' bytes, org ' + a48.org + ', end ' + a48.end
      + ', errors ' + a48.errors.length
      + (a48.errors.length ? ' [' + a48.errors.slice(0, 4).join(' | ') + ']' : '')
      + ', reports ' + b48.report.errors.length
      + (b48.report.errors.length ? ' [' + b48.report.errors.join(' | ') + ']' : ''));
  } catch (err) {
    say('  48K build failed: ' + (err && err.message ? err.message : err));
  }
  try {
    b128 = buildEngine(project, { banked: true });
    const a128 = assemble(b128.source);
    b128.asm = a128;
    say('  128K: ' + a128.bytes.length + ' bytes, org ' + a128.org + ', end ' + a128.end
      + ', P2END ' + (a128.labels.P2END != null ? a128.labels.P2END : '-')
      + ', errors ' + a128.errors.length
      + (a128.errors.length ? ' [' + a128.errors.slice(0, 4).join(' | ') + ']' : ''));
  } catch (err) {
    say('  128K build failed: ' + (err && err.message ? err.message : err));
  }
  try {
    const files = await buildShippedGames();
    say('  shipped: ' + files.map((f) => f.name + ' ' + f.bytes.length + ' B').join(', '));
  } catch (err) {
    say('  shipped build failed: ' + (err && err.message ? err.message : err));
  }

  // --- the forge playtest's tune ---
  const fNotes = forgeNotes(project);
  const eNotes = engineNotes(project);
  say('');
  say('FORGE PLAYTEST TUNE (js/audio.js of Speccy Forge: square wave at the note pitch)');
  const seen = new Set();
  for (const n of fNotes) {
    if (seen.has(n.pitch)) continue;
    seen.add(n.pitch);
    say('  MIDI ' + n.pitch + ' ' + describeNote(n.hz) + ' ' + n.hz.toFixed(1) + ' Hz');
  }
  say('  notes ' + fNotes.length + ', step ' + project.tune.stepMs + ' ms, pattern '
    + (TUNE_STEPS * project.tune.stepMs / 1000).toFixed(2) + ' s');

  // --- the engine's own TUNEDATA ---
  say('');
  say('ENGINE TUNEDATA (as the emulator was made to play it)');
  const eSeen = new Set();
  for (const n of eNotes.notes) {
    if (eSeen.has(n.pitch)) continue;
    eSeen.add(n.pitch);
    const half = n.delay * 26;
    const hz = TSTATES / (2 * half);
    say('  MIDI ' + n.pitch + ' ' + describeNote(n.hz) + ' delay ' + n.delay
      + ' (' + half + ' T, ' + hz.toFixed(1) + ' Hz, '
      + cents(hz, n.hz).toFixed(0) + ' cents from the note)');
  }

  // --- run the game in the emulator ---
  say('');
  say('EMULATOR');
  let files;
  try {
    files = await buildShippedGames();
  } catch (err) {
    say('  cannot run: the game did not build — ' + (err && err.message ? err.message : err));
    return;
  }
  const rom = stubRom();

  // The 128K snapshot, which is the one shown in the screenshot.
  const cases = [
    { label: '128K .sna', bits: 128, bytes: files[2].bytes, labels: b128 && b128.asm ? b128.asm.labels : {} },
    { label: '48K .z80', bits: 48, bytes: files[1].bytes, labels: b48 && b48.asm ? b48.asm.labels : {} }
  ];

  for (const c of cases) {
    say('');
    say('  ' + c.label + ' on a ' + c.bits + 'K');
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
    const framesWanted = 300;
    const read = readBeeper(m, c.labels, framesWanted);
    const card = cardFilter(read.raw);
    say('  frames ' + framesWanted + ' (' + (framesWanted / 50).toFixed(1) + ' s), toggles '
      + read.toggles.length + ', raw samples ' + read.raw.length
      + ', rms raw ' + rms(read.raw).toFixed(4) + ' / card ' + rms(card).toFixed(4));

    // Group the toggles into half-periods while the tune owns the speaker.
    const halves = [];
    for (let i = 1; i < read.toggles.length; i++) {
      const a = read.toggles[i - 1];
      const b = read.toggles[i];
      if (a.sndOn === 0 || a.sndSfx !== 0) continue;
      const gap = b.ts - a.ts;
      if (gap < 100 || gap > 60000) continue;
      halves.push({ at: b.ts / TSTATES, gap, hz: TSTATES / (2 * gap), delay: a.delay });
    }
    say('  tune half-periods read: ' + halves.length);
    // Group by delay (the note the engine set), and show the measured pitch
    // against the note the delay was written for.
    const byDelay = new Map();
    for (const h of halves) {
      if (!byDelay.has(h.delay)) byDelay.set(h.delay, []);
      byDelay.get(h.delay).push(h);
    }
    const rows = [];
    for (const [delay, list] of byDelay) {
      let sum = 0;
      for (const h of list) sum += h.gap;
      const meanGap = sum / list.length;
      const hz = TSTATES / (2 * meanGap);
      let lo = Infinity, hi = 0, varSum = 0;
      const gaps = list.map((h) => h.gap).sort((a, b) => a - b);
      for (const h of list) {
        if (h.gap < lo) lo = h.gap;
        if (h.gap > hi) hi = h.gap;
        varSum += (h.gap - meanGap) * (h.gap - meanGap);
      }
      const sd = Math.sqrt(varSum / list.length);
      const p10 = gaps[Math.floor(gaps.length * 0.1)];
      const p50 = gaps[Math.floor(gaps.length * 0.5)];
      const p90 = gaps[Math.min(gaps.length - 1, Math.floor(gaps.length * 0.9))];
      let inside = 0;
      for (const h of list) if (Math.abs(h.gap - delay * 26) <= delay * 26 * 0.05) inside++;
      // Which pitch this delay was written for: the note whose beeperDelay is
      // the nearest to it, and the note the delay itself stands for.
      const wanted = TSTATES / (2 * delay * 26);
      let best = null;
      for (const n of fNotes) {
        const d = Math.abs(beeperDelay(n.pitch) - delay);
        if (!best || d < best.d) best = { note: n, d };
      }
      rows.push({
        delay, n: list.length, meanGap, lo, hi, sd, p10, p50, p90,
        inside: inside / list.length,
        hz, wanted,
        note: best ? best.note : null,
        off: best ? cents(hz, best.note.hz) : NaN
      });
    }
    rows.sort((a, b) => a.delay - b.delay);
    for (const r of rows) {
      say('    delay ' + r.delay + ' ×' + r.n + ' · ' + r.meanGap.toFixed(0)
        + ' T a half period (' + r.hz.toFixed(1) + ' Hz) · p10/50/90 '
        + r.p10.toFixed(0) + '/' + r.p50.toFixed(0) + '/' + r.p90.toFixed(0)
        + ', sd ' + r.sd.toFixed(0) + ' T, within 5% ' + Math.round(r.inside * 100) + '% · written '
        + (r.note ? r.note.pitch + ' ' + describeNote(r.note.hz) + ' ' + r.note.hz.toFixed(1) + ' Hz'
          + ', ' + (r.off >= 0 ? '+' : '') + r.off.toFixed(0) + ' cents' : '-')
        + ' · ' + cents(r.hz, r.wanted).toFixed(0) + ' cents from its own delay');
    }

    // The card's waveform, as it is heard: its upward zero crossings.
    const rises = zeroCrossings(card);
    const cardByDelay = new Map();
    for (let i = 1; i < rises.length; i++) {
      const r = rises[i];
      // Find the nearest toggle pair to this rise to name its delay.
      const toggles = read.toggles;
      let lo = 0;
      let hi = toggles.length - 1;
      while (lo < hi) {
        const mid = (lo + hi) >> 1;
        if (toggles[mid].ts / TSTATES < r.at) lo = mid + 1; else hi = mid;
      }
      // Looking for the previous toggle; only use the gap when both are in the tune.
      const b = toggles[lo];
      const a = toggles[lo - 1];
      if (!a || !b || a.sndOn === 0 || a.sndSfx !== 0 || b.sndSfx !== 0) continue;
      const tGap = b.ts - a.ts;
      if (tGap < 100 || tGap > 60000) continue;
      const hz = SAMPLE_RATE / r.gap;
      if (!cardByDelay.has(a.delay)) cardByDelay.set(a.delay, []);
      cardByDelay.get(a.delay).push(hz);
    }
    const cRows = [];
    for (const [delay, list] of cardByDelay) {
      let sum = 0;
      for (const hz of list) sum += hz;
      const hz = sum / list.length;
      let best = null;
      for (const n of fNotes) {
        const d = Math.abs(beeperDelay(n.pitch) - delay);
        if (!best || d < best.d) best = { note: n, d };
      }
      cRows.push({ delay, n: list.length, hz, off: best ? cents(hz, best.note.hz) : NaN, note: best ? best.note : null });
    }
    cRows.sort((a, b) => a.delay - b.delay);
    say('  card output, from its own zero crossings:');
    for (const r of cRows) {
      say('    delay ' + r.delay + ' ×' + r.n + ' · ' + r.hz.toFixed(1) + ' Hz · '
        + (r.note ? r.note.pitch + ', ' + (r.off >= 0 ? '+' : '') + r.off.toFixed(0) + ' cents' : '-'));
    }

    // The picture: writes while the raster is on the paper (flicker), and how
    // many bytes were written in the top border before it.
    say('  picture: top border writes ' + read.visibleWrites.topBytes
      + ' bytes · visible-paper writes ' + read.visibleWrites.bytes
      + ' in ' + read.visibleWrites.frames + ' frames'
      + (read.visibleWrites.frames ? ', latest at ' + read.visibleWrites.maxT + ' T' : '')
      + ' (paper starts at ' + (PAPER_TOP * LINE_TSTATES) + ')');
    if (read.visibleWrites.sample) {
      say('    ' + read.visibleWrites.sample.slice(0, 14).join(' '));
    }
    if (read.visibleWrites.ranges.size) {
      const parts = [];
      for (const [page, n] of read.visibleWrites.ranges) parts.push('0x' + (page * 4096).toString(16) + ':' + n);
      say('    visible writes by page: ' + parts.join(' '));
    }
    // The first few toggles, so the start of the tune is seen.
    say('  first toggles: ' + read.toggles.slice(0, 8).map((t) =>
      'f' + t.frame + '@' + Math.round(t.t) + ' on=' + t.sndOn + ' sfx=' + t.sndSfx
      + ' d=' + t.delay + ' fr=' + t.frames).join(' | '));
    // How many toggles a second, which is the beeper tune's rate.
    const playSec = framesWanted / 50;
    say('  beeper flips/s ' + (read.toggles.length / playSec).toFixed(0));
    // How long the engine's own work takes a frame, against what its SNDWORK
    // calls claim for it, and where in the frame its toggles fall.
    const tf = read.trace.frames;
    if (tf.length) {
      const avg = (fn) => tf.reduce((s, f) => s + fn(f), 0) / tf.length;
      const work = avg((f) => f.work);
      const wait = avg((f) => f.wait);
      const claimed = avg((f) => f.claimed * 26);
      const calls = avg((f) => f.calls);
      say('  MAIN work ' + work.toFixed(0) + ' T a frame, WAITFRAME ' + wait.toFixed(0)
        + ' T · SNDWORK ' + calls.toFixed(1) + ' calls, claims ' + claimed.toFixed(0)
        + ' T (' + (work - claimed).toFixed(0) + ' T a frame unclaimed, '
        + ((work - claimed) / Math.max(1, calls)).toFixed(0) + ' T a call)');
      say('  work range ' + Math.min(...tf.map((f) => f.work)).toFixed(0)
        + '–' + Math.max(...tf.map((f) => f.work)).toFixed(0)
        + ' T, frames ' + tf.length);
    }
    const inWork = read.toggles.filter((t) => t.phase === 'work');
    const inWait = read.toggles.filter((t) => t.phase === 'wait');
    say('  toggles in work ' + inWork.length + ' · in the wait ' + inWait.length);
    // Half-periods measured by phase: the extra time over the note's own delay.
    for (const [name, list] of [['work', inWork], ['wait', inWait]]) {
      let n = 0, sumExtra = 0, sumGap = 0, sumOwn = 0;
      for (let i = 1; i < list.length; i++) {
        const a = list[i - 1];
        const b = list[i];
        if (b.ts - a.ts > 10000) continue;
        if (a.sndOn === 0 || a.sndSfx !== 0) continue;
        n++;
        sumGap += b.ts - a.ts;
        sumOwn += a.delay * 26;
      }
      if (n) {
        say('    ' + name + ': ' + n + ' half-periods, mean ' + (sumGap / n).toFixed(0)
          + ' T, own delay ' + (sumOwn / n).toFixed(0) + ' T, extra '
          + ((sumGap - sumOwn) / n).toFixed(0) + ' T ('
          + (100 * (sumGap - sumOwn) / sumOwn).toFixed(1) + '%)');
      }
    }
    if (read.trace.top) {
      say('  one steady frame\'s work, by label (T there, screen bytes written):');
      for (const row of read.trace.top) {
        say('    ' + row.name.padEnd(12) + ' ' + String(row.ts).padStart(6) + ' T  '
          + String(row.writes).padStart(4) + ' B');
      }
      const callers = Array.from(read.trace.callers)
        .map(([name, row]) => ({ name, n: row.n, a: row.a }))
        .sort((a, b) => b.n - a.n);
      say('  SNDWORK callers over the run (calls, steps claimed):');
      for (const row of callers.slice(0, 18)) {
        say('    ' + row.name.padEnd(12) + ' ' + String(row.n).padStart(6) + '  '
          + String(row.a).padStart(6));
      }
      const errs = Array.from(read.trace.errors)
        .map(([name, e]) => ({
          name, n: e.n, sum: e.sum, mean: e.sum / e.n,
          sd: Math.sqrt(Math.max(0, e.sum2 / e.n - (e.sum / e.n) * (e.sum / e.n))),
          min: e.min, max: e.max
        }))
        .sort((a, b) => Math.abs(b.sum) - Math.abs(a.sum));
      say('  SNDWORK timing error by caller (T actual minus claimed*26, per call, by total):');
      for (const r of errs) {
        say('    ' + r.name.padEnd(12) + ' ' + String(r.n).padStart(6)
          + ' · total ' + (r.sum >= 0 ? '+' : '') + r.sum.toFixed(0)
          + ' T (' + (r.sum / tf.length).toFixed(0) + '/frame) · mean '
          + (r.mean >= 0 ? '+' : '') + r.mean.toFixed(0)
          + ' T, sd ' + r.sd.toFixed(0) + ' T, range '
          + r.min.toFixed(0) + '..' + r.max.toFixed(0));
      }
    }
  }
}

run().catch((err) => {
  say('FAILED: ' + (err && err.stack ? err.stack : err));
});
