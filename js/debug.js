// Debug report: what the animation frames, the machine and the sound card did
// over the last seconds, as one text that leaves the phone.
//
// A game that stutters or a tune that stops of its own says nothing on a phone's
// screen, and the machine cannot be watched from inside it: the numbers say which
// part is behind it — animation frames that do not arrive, a frame that costs too
// much, or a sound card asking for samples the machine is not making.

// The last few seconds of animation frames, at 60 a second.
const RING = 300;
// A gap that costs the machine a frame at 50 Hz, and one that reads as a jump.
const SLOW_MS = 25;
const BAD_MS = 50;

export class DebugLog {
  constructor() {
    // A stutter is what the animation frames do: how often one arrives, how
    // long it waited and what it cost, kept over the last few hundred of them.
    this.rafMs = [];
    this.loopMs = [];
    this.longTasks = 0;
    this.longestTask = 0;
    this.observer = null;
    this.reset();
    // A long task is one piece of work that held the page for more than 50 ms,
    // the sound card included: it is the stutter the eye sees as a frozen
    // picture and the ear hears as a gap.
    try {
      if (typeof PerformanceObserver === 'function') {
        const observer = new PerformanceObserver((list) => {
          for (const entry of list.getEntries()) {
            this.longTasks++;
            if (entry.duration > this.longestTask) this.longestTask = entry.duration;
          }
        });
        observer.observe({ entryTypes: ['longtask'] });
        this.observer = observer;
      }
    } catch (err) {
      // A browser that reports no long tasks says the same in the loop costs.
      this.observer = null;
    }
  }

  reset() {
    this.rafMs.length = 0;
    this.loopMs.length = 0;
    this.ticks = 0;
    this.frames = 0;
    this.warps = 0;
    this.drawn = 0;
    this.same = 0;
    this.hiddenTicks = 0;
    this.behind = 0;
    this.jumped = 0;
    this.empty = 0;
    this.watchTicks = 0;
    this.lastNow = 0;
    this.lastRaf = 0;
    this.firstNow = 0;
    // The time the machine has actually run in, which is the second of play the
    // report counts its rates against: a machine stopped at a pause, or one whose
    // page was away, is not a machine that has made too little sound.
    this.playMs = 0;
  }

  // One animation frame, or one turn of the timer that stands in for animation
  // frames iOS has stopped sending: the gap it waited for, what it cost, and
  // what the machine did in it. `raced` is the time this turn spent racing a
  // tape load, which is no second of play: the next gap is measured from the
  // race's end, so neither the race nor the gap before it is lost from the
  // time the machine ran in.
  record(now, busy, frames, warped, drawn, hidden, behind, byTimer, raced) {
    const gap = this.lastNow && this.firstNow ? now - this.lastNow : 0;
    if (!this.firstNow) this.firstNow = now;
    this.lastNow = now + (raced || 0);
    // The gap between two animation frames is measured from the last animation
    // frame alone: a timer tick that stands in for a late one is not an
    // animation frame, and measuring from it reads every frame that follows as a
    // gap too short — 13.9 ms where the frames came 17.9 ms apart.
    const rafGap = !byTimer && this.lastRaf ? now - this.lastRaf : 0;
    if (!byTimer) this.lastRaf = now + (raced || 0);
    // A timer's turn is play time as well, and the frames it runs are the
    // machine's, but it is not an animation frame: its gap is no gap between
    // two animation frames, and the frames of animation did not arrive in it.
    if (!byTimer) this.ticks++;
    this.frames += frames;
    if (warped) this.warps++;
    if (drawn) this.drawn++;
    else if (frames) this.same++;
    if (hidden) this.hiddenTicks++;
    if (behind) this.behind++;
    // Two machine frames in one animation frame move the player twice at once,
    // which is the jump a game's walk is seen to make.
    if (frames > 1) this.jumped += frames - 1;
    // A tick that runs no frame leaves the picture as it was: the eye sees the
    // same picture twice, which is what judder is made of on a 60 Hz screen.
    if (!frames) this.empty++;
    if (gap > 0) this.playMs += gap;
    if (rafGap > 0) push(this.rafMs, rafGap);
    push(this.loopMs, busy);
  }

  // The timer that stands in for animation frames while iOS has stopped sending
  // them: the clock then only turns when it fires, so the sound and the picture
  // go on between two animation frames that never arrive.
  watch() {
    this.watchTicks++;
  }

  // No animation frame is being handled — the machine is paused or not running
  // yet — so the next gap is not a wait for one and would read as a stall.
  idle() {
    this.lastNow = 0;
    this.lastRaf = 0;
  }
}

function push(list, value) {
  list.push(value);
  if (list.length > RING) list.shift();
}

// --- the report -------------------------------------------------------
export function buildReport(state) {
  const { debug, machine, audio, settings, roms, samples, paused, hidden } = state;
  // The seconds of play are the ones the machine ran in: a pause, a page that was
  // away and a tape load that was raced make no frames and no samples, so counting
  // them would read as a phone that is too slow and a machine that makes too
  // little sound, when neither is so.
  const playSec = Math.max(0.001, debug.playMs / 1000);
  const raf = statsOf(debug.rafMs);
  const loop = statsOf(debug.loopMs);
  const card = audio.stats;
  const out = [];
  const line = (text) => out.push(text);

  line('ZX Spectrum — debug report');
  line(stamp(new Date()) + ' · ' + playSec.toFixed(1) + ' s of play'
    + (paused ? ' · paused' : '') + (hidden ? ' · page hidden' : ''));
  line('');
  line('DEVICE');
  line('  ' + deviceLine());
  line('');
  line('MACHINE');
  line('  ' + machineLine(machine, roms, settings));
  line('  ' + tapeLine(machine.tape));
  // The program in memory, as the bytes it is made of: a program that reads as
  // nonsense at its first line is a load that landed wrong, and these say
  // whether its bytes arrived as the tape holds them.
  line('  ' + programLine(machine));
  line('');
  line('ANIMATION FRAMES');
  if (raf.n) {
    line('  ' + (debug.ticks / playSec).toFixed(1) + '/s · every ' + f1(raf.mean)
      + ' ms, 95% within ' + f1(raf.p95) + ', longest ' + f1(raf.max)
      + ' · ' + over(debug.rafMs, SLOW_MS) + ' over ' + SLOW_MS + ' ms, '
      + over(debug.rafMs, BAD_MS) + ' over ' + BAD_MS + ' ms');
    line('  loop cost ' + f1(loop.mean) + ' ms, 95% within ' + f1(loop.p95)
      + ', longest ' + f1(loop.max) + ' · long tasks ' + debug.longTasks
      + ', longest ' + Math.round(debug.longestTask) + ' ms');
  } else {
    line('  no animation frame yet');
  }
  line('  ' + debug.ticks + ' ticks in ' + playSec.toFixed(1) + ' s · machine frames '
    + debug.frames + ' (' + (debug.frames / playSec).toFixed(1) + '/s) · empty ticks '
    + debug.empty + ' (' + share(debug.empty, debug.ticks) + '%)');
  line('  drawn ' + debug.drawn + ' · picture unchanged ' + debug.same
    + ' · behind the clock ' + debug.behind + ' · steps of two frames ' + debug.jumped
    + ' · warped ' + debug.warps + ' · while the menu was open ' + debug.hiddenTicks);
  line('  timer ticks ' + debug.watchTicks
    + ' — used only while animation frames are late or stopped');
  line('');
  line('SOUND');
  line('  card ' + cardLine(audio, card));
  line('  pulls ' + card.pumps + ' · longest gap ' + Math.round(card.gapMax)
    + ' ms · missing ' + card.missing + ' samples · dropped ' + card.dropped);
  const rate = samples && playSec > 0.5 ? samples.count / playSec : 0;
  line('  the machine makes ' + (rate ? Math.round(rate) : '-') + ' samples/s · the card asks for '
    + (audio.ctx ? audio.ctx.sampleRate : 48000) + '/s');
  line('  ' + ayLine(machine.ay, playSec));
  line('  beeper ' + machine.beeper + ' · ' + Math.round((machine.beeperFlips || 0) / playSec)
    + ' flips/s, which is a 48K game\'s tune · border ' + machine.border);
  line('');
  line('WHAT IT MEANS');
  line('  frames well under 50/s, or a long loop cost: the phone is the limit,');
  line('  and the sound stops with the samples it does not get.');
  line('  frames at 50/s and a cheap loop with the music stopped: the game');
  line('  itself stopped writing the AY, and the registers above say how. A 48K');
  line('  has no AY at all: its tune is the beeper flips above, and none of');
  line('  them is a game that has stopped playing.');
  line('  samples missing with a queue that ran short: the sound broke up in');
  line('  the card, which is the cushion or the phone and not the game.');
  line('  a card interrupted or suspended: iOS has taken the sound away — the');
  line('  page was put away, or the phone was in a call — and nothing is heard');
  line('  through it until it is given back, however the game is playing.');
  line('  steps of two frames: two game frames were shown in one, which is a');
  line('  walk that jumps rather than a game that stutters.');
  return out.join('\n');
}

function statsOf(list) {
  if (!list.length) return { n: 0, mean: 0, p95: 0, max: 0 };
  const sorted = list.slice().sort((a, b) => a - b);
  let total = 0;
  for (const v of sorted) total += v;
  return {
    n: sorted.length,
    mean: total / sorted.length,
    p95: sorted[Math.min(sorted.length - 1, Math.floor(sorted.length * 0.95))],
    max: sorted[sorted.length - 1]
  };
}

function over(list, limit) {
  let n = 0;
  for (const v of list) if (v > limit) n++;
  return n;
}

function share(part, whole) {
  return whole ? Math.round(part * 100 / whole) : 0;
}

function f1(v) {
  return (Math.round(v * 10) / 10).toFixed(1);
}

function stamp(date) {
  const pad = (v) => (v < 10 ? '0' : '') + v;
  return date.getFullYear() + '-' + pad(date.getMonth() + 1) + '-' + pad(date.getDate())
    + ' ' + pad(date.getHours()) + ':' + pad(date.getMinutes()) + ':' + pad(date.getSeconds());
}

function hex(v, digits) {
  const s = (v >>> 0).toString(16).toUpperCase();
  return ('00000000' + s).slice(-digits);
}

function deviceLine() {
  const screen = window.screen || {};
  const width = screen.width || window.innerWidth;
  const height = screen.height || window.innerHeight;
  const dpr = Math.round((window.devicePixelRatio || 1) * 100) / 100;
  const cores = navigator.hardwareConcurrency || 0;
  return width + 'x' + height + ' at ' + dpr + 'x · '
    + (cores ? cores + ' cores · ' : '') + (navigator.userAgent || 'no user agent');
}

function machineLine(machine, roms, settings) {
  const parts = [];
  parts.push(machine.is128 ? '128K' : '48K');
  parts.push('ROMs ' + (roms.rom48 && roms.rom128 ? '48K and 128K imported'
    : roms.rom48 ? '48K imported'
      : roms.rom128 ? '128K imported' : 'none imported'));
  parts.push('PC ' + hex(machine.z80.pc, 4));
  parts.push('frame ' + machine.frameCount);
  parts.push('sample rate ' + machine.sampleRate + ' Hz, ' + f1(machine.tsPerSample) + ' T-states a sample');
  if (machine.loopAt >= 0) parts.push('sitting in a loop at ' + hex(machine.loopAt, 4));
  if (machine.loading) parts.push('the ROM loader is running');
  else if (machine.tapeWanted) parts.push('the ROM loader wants a tape');
  if (machine.is128) {
    // Which of the two ROMs is in the first slot, and which RAM bank and screen
    // the machine has paged: a 128 that falls back to 48 BASIC says so here.
    const rom = machine.pages[0];
    const chip = rom === machine.rom128 ? 'ROM 0'
      : rom === machine.rom48 ? 'ROM 1' : 'no ROM';
    parts.push(chip + ', page ' + hex(machine.ramBank, 1) + ', screen ' + machine.screenBank
      + (machine.locked ? ', locked' : ''));
  }
  parts.push('volume ' + Math.round(settings.volume * 100) + '%'
    + (settings.scanlines ? ', scanlines' : '') + (settings.crop ? ', border hidden' : ''));
  return parts.join(' · ');
}

function tapeLine(tape) {
  if (!tape || !tape.inserted) return 'tape none';
  const size = Math.max(1, Math.round((tape.size || 0) / 1024)) + ' KB';
  return 'tape ' + tape.name + ' · ' + tape.format + ' · ' + size + ' · '
    + (tape.playing ? 'playing at ' + Math.round(tape.progress() * 100) + '%' : 'stopped');
}

// The program in memory, as the first bytes it is made of: a program that reads
// as nonsense at its first line is a load that landed wrong, and these say
// whether its bytes arrived as the tape holds them.
function programLine(machine) {
  const prog = machine.read(0x5c53) | (machine.read(0x5c54) << 8);
  if (prog < 0x5c00 || prog >= 0xff00) return 'program none';
  let text = 'program at ' + hex(prog, 4) + ' ·';
  for (let i = 0; i < 24; i++) text += ' ' + hex(machine.read(prog + i), 2);
  return text;
}

function cardLine(audio, stats) {
  if (!audio.ctx) return 'not started — nothing has been played yet';
  const rate = audio.sampleRate;
  const low = stats.low === Infinity ? 0 : stats.low;
  return audio.ctx.state + ' · ' + rate + ' Hz · queued '
    + Math.round(audio.buffered() * 1000 / rate) + ' ms (low '
    + Math.round(low * 1000 / rate) + ', high ' + Math.round(stats.high * 1000 / rate) + ')'
    + ' · cushion ' + Math.round(audio.cushionMs || 0) + ' ms';
}

// The AY as the game left it: the period and volume of each channel, the mixer
// and the envelope, and how often it was written — a tune that stops has either
// stopped being written or been silenced in these registers.
function ayLine(ay, playSec) {
  const r = ay.regs;
  const channels = [];
  for (let c = 0; c < 3; c++) {
    const period = (r[c * 2] | (r[c * 2 + 1] << 8)) & 0x0fff;
    const vol = r[8 + c];
    channels.push(hex(period, 3) + '/' + (vol & 0x0f) + ((vol & 0x10) ? 'E' : ''));
  }
  return 'AY writes ' + Math.round((ay.writes || 0) / playSec) + '/s ('
    + (ay.writes || 0) + ' since reset) · channels ' + channels.join(' ')
    + ' (period/volume) · mixer ' + hex(r[7], 2)
    + ' · envelope ' + hex(r[13], 2) + '/' + hex(r[11] | (r[12] << 8), 4)
    + ' · selected ' + (ay.selected & 0x0f);
}
