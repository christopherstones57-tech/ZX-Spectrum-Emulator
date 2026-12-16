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

// One 48K frame in milliseconds, as the loop in main.js runs it: the machine's
// own fifty a second, which is what the frames owed are counted in.
const FRAME_MS = 69888 / 3500;
// The most a second of the machine held for the history is: a second that
// stretched past this ran across a pause, a boot or a page put away, and no
// second of the machine's own fifty was played in it.
const SECOND_MS = 2500;
// The seconds of play the report's history keeps, the last of them last.
const SECONDS = 8;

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
    // The frames the machine's clock owed and threw away, so a machine that
    // runs short of its own fifty says which of the two took them: a debt
    // longer than the loop keeps, or the clocks dropped at a stop.
    this.lostBacklog = 0;
    this.lostStop = 0;
    // The spells the page was held up for longer than the loop keeps, and how
    // long they lasted: the machine did not run in them at all, so they are no
    // second of play and took no frames of the machine's own.
    this.holds = 0;
    this.holdMs = 0;
    // The pauses of the machine and the time they lasted: the pair of them is
    // the time the report's play time leaves out.
    this.stops = 0;
    this.stoppedMs = 0;
    // The last seconds of play, and the one still filling: what the history
    // and the live line over the picture are read from.
    this.secs = [];
    this.sec = null;
    // The gap the last turn waited for, which is the time the frames it ran
    // were run in: the second those frames are counted in counts it as its own
    // time.
    this.lastGap = 0;
    // The ticks and frames since the last second was read, which are put into
    // the second still filling when the sound's own numbers arrive, and the
    // samples the machine had made then, which is where that second starts
    // them from: a second starts counting its samples at the last turn rather
    // than at the one that opens it, since that turn's samples are already
    // made by the time the second is opened.
    this.newTicks = 0;
    this.newFrames = 0;
    this.lastMade = 0;
  }

  // Frames the clock owed and threw away, by why: 'backlog' is a debt longer
  // than the quarter of a second the loop keeps, which is a phone too slow to
  // pay it back three frames a turn, and 'stop' the clocks dropped when the
  // machine was paused, booted or held up with the page. They are the frames
  // the machine did not run, which are the samples the card is not given.
  drop(frames, why) {
    if (!(frames > 0)) return;
    if (why === 'backlog') this.lostBacklog += frames;
    else this.lostStop += frames;
  }

  // The page held up for longer than the most the loop keeps: the machine did
  // not run in the spell at all, so it is no second of play and took no frames
  // of its own — the loop starts the clock again after it and empties the
  // card's queue with its cushion put back, so the machine's own fifty and the
  // card's samples are in step from there. The spell and the time it lasted
  // are what the report reads.
  held(ms) {
    if (!(ms > 0)) return;
    this.holds++;
    this.holdMs += ms;
  }

  // A pause of the machine, and how long it lasted: the report's play time is
  // the time the machine ran in, so a wait at a pause is no second of a phone
  // too slow or a game that has stopped making sound.
  stopped(ms) {
    if (!(ms > 0)) return;
    this.stops++;
    this.stoppedMs += ms;
  }

  // One second of the machine as the report's history and the live line over
  // the picture read it: the ticks and frames run, the samples made and the
  // queue the card pulled from.
  second(made, queueMs, running) {
    let b = this.sec;
    if (!b) {
      // The samples made since the last turn belong to this second as its ticks
      // and frames do, so they are counted from the count the last turn left
      // rather than from the one this turn has made already: opened on this
      // turn's own count, the turn that opens a second is counted in its
      // frames and not in its samples, and the line reads a frame a second
      // more than the samples beside it — 51.0 frames/s where 47924 samples/s
      // is the fifty it ran.
      b = this.sec = {
        span: 0, ticks: 0, frames: 0, made: this.lastMade, samples: 0,
        low: queueMs, high: queueMs, away: 0
      };
    }
    // The time this second's turns ran in is the gaps they waited for, which
    // is the time the frames they ran were run in: the turn that opens a
    // second ran its frames in the gap before it, so that gap is counted here
    // too. Measured from the moment of the turn itself, that gap's frames are
    // counted in the second and its time is not, and every rate it gives reads
    // two per cent over — 51.0 frames/s and 48,885 samples/s where the machine
    // ran the fifty and made the 48,000 samples the card asks for. Wall time
    // is not this time either: a tape load that was raced in it is no second
    // of the machine's own.
    b.span += this.lastGap;
    b.ticks += this.newTicks;
    b.frames += this.newFrames;
    this.newTicks = 0;
    this.newFrames = 0;
    b.samples = made - b.made;
    this.lastMade = made;
    if (queueMs < b.low) b.low = queueMs;
    if (queueMs > b.high) b.high = queueMs;
    if (!running) b.away++;
    if (b.span < 1000) return;
    this.sec = null;
    if (b.span >= SECOND_MS) return;
    this.secs.push(b);
    if (this.secs.length > SECONDS) this.secs.shift();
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
    // The gap this turn waited for is the time the frames it runs are run in,
    // so the second they are counted in counts that gap as its own time (see
    // second).
    this.lastGap = gap;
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
    // What this turn ran is put into the second the history is counting, which
    // the sound's own numbers complete (see second). A timer's turn is counted
    // with the frames the machine ran and not with the ticks: the history's
    // ticks are the animation frames that arrived, as the count above the
    // history is, so a second that stood on the timer alone read 65 ticks where
    // 56.3 animation frames arrived in it and 475 timer turns ran in the whole
    // run beside them.
    if (!byTimer) this.newTicks++;
    this.newFrames += frames;
  }

  // The timer that stands in for animation frames while iOS has stopped sending
  // them: the clock then only turns when it fires, so the sound and the picture
  // go on between two animation frames that never arrive.
  watch() {
    this.watchTicks++;
  }

  // No animation frame is being handled — the machine is paused or not running
  // yet, or the page was held up — so the next gap is not a wait for one and
  // would read as a stall.
  idle() {
    this.lastNow = 0;
    this.lastRaf = 0;
    this.lastGap = 0;
    // A second that ran across a stop is no second of play: what it counted so
    // far is dropped with the stop rather than divided by a span stretched over
    // it, which would read as a handful of ticks a second. The samples made
    // before the stop were already counted in the last second the history
    // keeps, and none is made during it, so the next second starts from the
    // count the last turn left.
    this.sec = null;
    this.newTicks = 0;
    this.newFrames = 0;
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
  // away or held up and a tape load that was raced make no frames and no samples,
  // so counting them would read as a phone that is too slow and a machine that
  // makes too little sound, when neither is so.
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
  // The frames the machine's own clock owed and never ran: they are the sound
  // the card is not given, and which of the two took them says where the
  // machine fell short of its own fifty a second.
  const owed = debug.playMs / FRAME_MS;
  const lost = debug.lostBacklog + debug.lostStop;
  line('  owed ' + f1(owed) + ' frames · lost ' + f1(lost) + ' (a debt over 12 frames '
    + f1(debug.lostBacklog) + ', at a stop ' + f1(debug.lostStop) + ')');
  line('  drawn ' + debug.drawn + ' · picture unchanged ' + debug.same
    + ' · behind the clock ' + debug.behind + ' · steps of two frames ' + debug.jumped
    + ' · warped ' + debug.warps + ' · while the menu was open ' + debug.hiddenTicks);
  line('  timer ticks ' + debug.watchTicks
    + ' — used only while animation frames are late or stopped');
  line('  stopped ' + debug.stops + ' time' + (debug.stops === 1 ? '' : 's') + ' for '
    + (debug.stoppedMs / 1000).toFixed(1) + ' s — left out of the play time above');
  // The page held up for longer than the loop keeps: the machine did not run in
  // it at all, so no frame of its own and no sample of the card came of it.
  if (debug.holds) {
    line('  the page held up ' + debug.holds + ' time' + (debug.holds === 1 ? '' : 's')
      + ' for ' + (debug.holdMs / 1000).toFixed(1) + ' s — the machine did not run in it,'
      + ' and it is left out of the play time above');
  }
  line('');
  line('SOUND');
  line('  card ' + cardLine(audio, card));
  line('  pulls ' + card.pumps + ' · longest gap ' + Math.round(card.gapMax)
    + ' ms · missing ' + card.missing + ' samples · dropped ' + card.dropped);
  line('  short ' + card.shorts + ' pulls · cushion put back ' + card.primes
    + ' times (' + card.reprimes + ' at a short pull) · trim dropped '
    + card.trims + ' times');
  const rate = samples && playSec > 0.5 ? samples.count / playSec : 0;
  const asked = audio.ctx ? audio.ctx.sampleRate : 48000;
  // The difference is rounded as the two rates beside it are: a machine making
  // 47,999.6 samples/s where the card asks 48,000 reads as short by nothing
  // at all, and the verdict below is worked out from the same rounding.
  const off = rate ? Math.round(rate - asked) : 0;
  line('  the machine makes ' + (rate ? Math.round(rate) : '-') + ' samples/s · the card asks for '
    + asked + '/s · ' + (rate ? (off < 0 ? 'short ' + (-off) + '/s'
      : off > 0 ? 'over ' + off + '/s' : 'the same rate') : 'no rate yet'));
  line('  ' + ayLine(machine.ay, playSec));
  line('  beeper ' + machine.beeper + ' · ' + Math.round((machine.beeperFlips || 0) / playSec)
    + ' flips/s, which is a 48K game\'s tune · border ' + machine.border);
  line('');
  // The last seconds of play: a drift the whole run's average hides is a
  // second that reads short or over, and the queue beside it says whether the
  // sound was kept ahead of the card or ran out at that moment.
  line('LAST SECONDS');
  if (!debug.secs.length) {
    line('  nothing counted yet');
  } else {
    for (const b of debug.secs) {
      const per = 1000 / b.span;
      line('  ' + pad(Math.round(b.ticks * per), 3) + ' ticks · '
        + pad(f1(b.frames * per), 4) + ' frames/s · '
        + pad(Math.round(b.samples * per), 5) + ' samples/s · queue '
        + Math.round(b.low) + '..' + Math.round(b.high) + ' ms · '
        + (b.away ? 'card away in ' + b.away + ' turns' : 'card up'));
    }
  }
  line('');
  // What the numbers above say, worked out here rather than read off a legend:
  // which part is behind a stutter or a tune that stops, and where the frames
  // and the samples went.
  line('DIAGNOSIS');
  for (const text of diagnose(state, playSec, raf, loop, rate)) line('  ' + text);
  return out.join('\n');
}

// The verdict the numbers give, as lines: the phone, the page held up, the
// machine's own clock, the samples the card asks for, the crack in the sound,
// the card taken away and the tune. Each is worked out from the counts above,
// so a run says which part is behind it and how far.
function diagnose(state, playSec, raf, loop, rate) {
  const { debug, machine, audio } = state;
  const card = audio.stats;
  const out = [];
  const say = (text) => out.push(text);
  const asked = audio.ctx ? audio.ctx.sampleRate : 48000;

  // The machine against its own clock: frames owed over frames run, which is
  // also what says whether the phone is the limit — a late frame the machine
  // paid back leaves it running its own fifty, so the phone delayed the frames
  // and never held the machine short.
  const owedRate = 1000 / FRAME_MS;
  const frameRate = debug.frames / playSec;
  const lost = debug.lostBacklog + debug.lostStop;
  const shortFrames = owedRate - frameRate;

  // The phone: animation frames that arrive late, or a turn of the loop that
  // costs more than half a frame of the machine's own — and the machine short
  // of its own fifty with them. The report read 2 of the last 300 ticks over
  // 50 ms late where a tick cost 0.3 ms, and the machine ran its own 50.1
  // frames/s: the late frames were paid back, so the phone was no limit on
  // the machine, however late they came.
  const slow = raf.n ? over(debug.rafMs, BAD_MS) : 0;
  if (!raf.n) {
    say('no animation frame has been counted yet');
  } else if ((slow > 0 || loop.mean > FRAME_MS / 2) && shortFrames > 0.05) {
    say('the phone is the limit: ' + slow + ' of the last ' + debug.rafMs.length
      + ' ticks came over ' + BAD_MS + ' ms late, a tick costs ' + f1(loop.mean)
      + ' ms, longest ' + f1(loop.max) + ' ms, and the machine runs '
      + f1(frameRate) + ' frames/s of the ' + f1(owedRate) + ' it owes');
  } else if (slow > 0) {
    say('the phone is not the limit: ' + slow + ' of the last ' + debug.rafMs.length
      + ' ticks came over ' + BAD_MS + ' ms late and were paid back, and the machine '
      + 'runs its own ' + f1(frameRate) + ' frames/s, a tick costing '
      + f1(loop.mean) + ' ms, longest ' + f1(loop.max) + ' ms');
  } else {
    say('the phone is not the limit: ticks come every ' + f1(raf.mean)
      + ' ms and a tick costs ' + f1(loop.mean) + ' ms');
  }

  // The page held up: iOS stopped animation frames and the timer both, or a
  // spell of work held the thread, and the machine did not run at all in it. It
  // is no second of play — the machine's own fifty is not short by it — but
  // nothing is made for the card while it lasts, which is the crack heard in
  // place of the tune.
  if (debug.holds) {
    say('the page was held up ' + debug.holds + ' time' + (debug.holds === 1 ? '' : 's')
      + ' for ' + (debug.holdMs / 1000).toFixed(1) + ' s · the machine did not run in it,'
      + ' so it is no second of play, and the sound stops with the card for as long as '
      + 'it lasts, since nothing is made for it');
  }

  // The machine against its own clock: frames owed over frames run.
  if (shortFrames > 0.05) {
    const why = [];
    if (debug.lostBacklog > 0.5) why.push(f1(debug.lostBacklog) + ' at a debt over 12 frames');
    if (debug.lostStop > 0.5) why.push(f1(debug.lostStop) + ' where it stopped');
    const total = lost > 0.5 ? f1(lost) + ' frames lost'
      : f1(shortFrames * playSec) + ' frames short, and none of them at the clock\'s caps';
    say('the machine runs ' + f1(frameRate) + ' frames/s where its clock owes '
      + f1(owedRate) + ': ' + total
      + (why.length ? ' — ' + why.join(', ') : '')
      + ', and each frame is ' + Math.round(asked * FRAME_MS / 1000)
      + ' samples the card is not given');
  } else if (shortFrames < -0.05) {
    say('the machine runs ' + f1(frameRate) + ' frames/s where its clock owes '
      + f1(owedRate) + ': ' + f1(-shortFrames * playSec) + ' frames more than owed, '
      + 'which fill the queue and are dropped by the trim');
  } else {
    say('the machine runs its own ' + f1(frameRate) + ' frames/s');
  }

  // The samples the machine makes against the ones the card pulls. The line
  // above rounds both rates to a sample a second, so the verdict is worked out
  // from the same rounding: the report read the machine making 47,992
  // samples/s, 8 short a second, and a verdict that called that the 48,000 the
  // card asks for contradicted the line over it. The shortfall there was the
  // 0.6 frames the clock dropped at a stop — 438 samples over 54.8 s of play,
  // 9 ms of sound, which the cushion of 280 ms covered and no pull found
  // short.
  if (rate > 0) {
    const diff = asked - rate;
    const off = Math.round(rate - asked);
    if (diff > 10) {
      say('the machine makes ' + Math.round(rate) + ' samples/s where the card asks '
        + asked + ': ' + Math.round(diff) + ' short a second, so a second of sound '
        + 'is ' + f1(diff * 1000 / asked) + ' ms behind and the queue drains by '
        + 'that much until it is put back');
    } else if (diff < -10) {
      say('the machine makes ' + Math.round(rate) + ' samples/s where the card asks '
        + asked + ': ' + Math.round(-diff) + ' over a second, so the queue fills '
        + 'past the trim and ' + card.dropped + ' samples were dropped');
    } else if (off < 0) {
      say('the machine makes ' + Math.round(rate) + ' samples/s where the card asks '
        + asked + ': ' + (-off) + ' short a second, ' + Math.round(diff * playSec)
        + ' samples the card is not given in ' + playSec.toFixed(1) + ' s of play, '
        + 'which the cushion of ' + Math.round(audio.cushionMs || 0) + ' ms covers');
    } else if (off > 0) {
      say('the machine makes ' + Math.round(rate) + ' samples/s where the card asks '
        + asked + ': ' + off + ' over a second, which the queue holds only until '
        + 'it passes the cushion of ' + Math.round(audio.cushionMs || 0) + ' ms');
    } else {
      say('the machine makes the ' + asked + ' samples/s the card asks for');
    }
  }

  // The crack in the sound: a pull that found the queue short is what it is
  // heard as, and the queue's low against its cushion says where it came
  // from — a frame that comes later than the cushion holds drains the queue
  // below what a pull asks for, and the cushion put back at such a pull lifts
  // it again. The report read the queue low at 9 ms against a cushion of
  // 80 ms, with a frame 82 ms late: 2 pulls 714 samples short.
  if (card.missing > 0) {
    const low = card.low === Infinity ? 0 : card.low * 1000 / asked;
    say('the sound cracked: ' + card.shorts + ' pulls found the queue short and '
      + card.missing + ' samples were missing · the queue fell to '
      + Math.round(low) + ' ms where its cushion is '
      + Math.round(audio.cushionMs || 0) + ' ms'
      + (raf.n ? ', and the longest wait between two animation frames was '
        + f1(raf.max) + ' ms' : '')
      + ' · the cushion was put back ' + card.primes + ' times, ' + card.reprimes
      + ' of them at a pull that found it short · the trim dropped '
      + card.dropped + ' samples');
  } else if (card.dropped > 0) {
    say('no crack: the queue was never short, and the trim dropped ' + card.dropped
      + ' samples to keep the sound with the picture');
  } else {
    say('no crack: every one of the ' + card.pumps + ' pulls found the queue full');
  }

  // The card taken away: iOS gives the session a state of its own, and the
  // machine goes on making samples nothing is heard through.
  if (card.awaySpells > 0) {
    say('iOS took the card away ' + card.awaySpells + ' time'
      + (card.awaySpells === 1 ? '' : 's') + ' for '
      + (card.awayMs / 1000).toFixed(1) + ' s of play · nothing is heard through '
      + 'it until it is given back');
  } else if (!audio.ctx) {
    say('the card was never started: nothing has been heard yet');
  } else {
    say('the card was up for the whole run');
  }

  // The tune: the AY on a 128, the beeper on a 48K, or neither.
  const ayWrites = machine.is128 ? (machine.ay.writes || 0) : 0;
  const flips = Math.round((machine.beeperFlips || 0) / playSec);
  if (ayWrites > 0) {
    say('the tune is written to the AY: ' + Math.round(ayWrites / playSec)
      + ' writes/s, ' + flips + ' beeper flips/s beside it');
  } else if (flips > 0) {
    say('the tune is the beeper: ' + flips + ' flips/s, and the AY was never written');
  } else {
    say('no tune: the AY was never written and the beeper did not flip');
  }
  return out;
}

// The live line over the picture while the game runs: the last second's ticks
// and frames, the samples the machine made against what the card asks, and the
// queue at this moment, so a stutter or a tune that stops is read as it happens
// rather than copied out of the report after it.
export function buildHud(state) {
  const { debug, audio, paused } = state;
  if (paused) return 'paused';
  const card = audio.stats;
  const asked = audio.ctx ? audio.ctx.sampleRate : 48000;
  const queue = audio.ctx ? Math.round(audio.buffered() * 1000 / asked) : 0;
  const b = debug.secs[debug.secs.length - 1] || debug.sec;
  const out = [];
  if (b && b.span > 50) {
    const per = 1000 / b.span;
    out.push(Math.round(b.ticks * per) + ' ticks/s · ' + f1(b.frames * per)
      + ' frames/s · ' + Math.round(b.samples * per) + ' of ' + asked + ' samples/s');
  } else {
    out.push('counting…');
  }
  out.push('queue ' + queue + ' ms · ' + card.shorts + ' short · ' + card.dropped
    + ' dropped · ' + (audio.ctx ? (audio.running ? 'card up' : 'card away') : 'no card'));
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

// A column of the history, right-aligned to its width: the report is read in a
// fixed-pitch face, so the numbers of a second line up under one another.
function pad(text, width) {
  const s = String(text);
  return s.length >= width ? s : ' '.repeat(width - s.length) + s;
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
