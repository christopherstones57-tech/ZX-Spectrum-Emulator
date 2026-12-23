// Application: screen, sound, joystick, keyboard, tape, menus and save states.

import { Machine, RASTER_W, RASTER_H, romKind } from './machine.js';
import { SpectrumKeyboard, KEYBOARD_ROWS, KEY_BY_ID, loadSequence, physicalKey } from './keys.js';
import { AudioOutput } from './audio.js';
import { DebugLog, buildReport, buildHud } from './debug.js';
import { loadSNA, loadZ80 } from './snapshot.js';
import * as store from './storage.js';

const $ = (id) => document.getElementById(id);

function showError(message) {
  const banner = $('banner');
  if (!banner) return;
  banner.textContent = message;
  banner.classList.remove('hidden');
}

window.addEventListener('error', (e) => {
  if (e && e.message) showError('Error: ' + e.message);
});
window.addEventListener('unhandledrejection', (e) => {
  const reason = e && e.reason;
  showError('Error: ' + (reason && reason.message ? reason.message : String(reason)));
});

// ------------------------------------------------------------- the badge
// The page the app is published on carries a pill of its own in the corner,
// "Made with FreeMilk", which sits over the bottom right of the picture and
// takes the taps there: on a phone it covers the corner of KEYBOARD, and in
// landscape the lower edge of FIRE. It is not this app's. No style of the page's
// can move it or put it away: the pill's own styles sit inside its shadow root
// and every one of them is marked important. It is put in a holder instead,
// which is moved off the screen — a transform on an ancestor is what a fixed
// element below it is placed against, and the pill's position is not the page's
// to change.
function moveBadgeAway() {
  const holder = $('badge-away');
  const badge = document.querySelector('freemilk-badge');
  if (!holder || !badge || badge.parentNode === holder) return;
  holder.appendChild(badge);
}

moveBadgeAway();
// The badge is written into the page as it is served, so it is there before this
// runs; watching the page keeps it away should it be put back later.
new MutationObserver(moveBadgeAway).observe(document.body, { childList: true });

const machine = new Machine();
const kb = new SpectrumKeyboard(machine);
const audio = new AudioOutput();
// What the animation frames, the machine and the sound card did, for the debug
// report in the menu: a game that stutters or a tune that stops says nothing on
// a phone's screen, and these numbers say which part is behind it.
const debug = new DebugLog();
// The sound samples the machine has made: a machine that makes fewer a second
// than the card asks for drains the queue, and that is a tune that stops.
const made = { count: 0 };
// A tape load is run as fast as the phone allows: what is made for the sound
// card meanwhile is a load played at twenty times its speed, which is noise, so
// nothing is written to it while the machine is catching up.
let warping = false;
machine.onSample = (s) => {
  if (warping) return;
  audio.write(s);
  made.count++;
};

const settings = {
  model: 48,
  joystick: 'kempston',
  pad: 'stick',
  volume: 0.8,
  crop: false,
  scanlines: false,
  wake: true,
  hud: false
};

let rom48 = null;
let rom128 = null;
let rom48Bad = false;
let rom128Bad = false;
let currentGame = '';
let running = false;
let paused = false;
// When the machine was paused, which the report counts apart from play time.
let pausedAt = 0;
// When the live line over the picture was last written, so it costs the loop
// nothing at every frame of the machine.
let lastHudAt = 0;
// A machine paused because the page went away is started again by itself: the
// person only left the app for a moment and did not press PAUSE.
let pausedByHide = false;
let lastFrame = 0;
let frameAcc = 0;

// ------------------------------------------------------------------ canvas
const screenEl = $('screen');
const screenCtx = screenEl.getContext('2d', { alpha: false });
let imageData = null;
let pixels32 = null;

// How much larger than the stage the picture may be drawn, so the action can be
// followed closely on a phone, and smaller again to see all of the border. The
// zoom is for this session only: every launch and every game start fitted, so a
// picture left clipped cannot look like a broken machine.
const ZOOM_STEPS = [0.5, 0.75, 1, 1.5, 2, 3];
let zoomLevel = 1;

// Where the picture has been dragged to while it is larger than the stage.
const pan = { x: 0, y: 0 };
let panPointer = null;
let panFrom = null;

function setupCanvas() {
  screenEl.width = settings.crop ? 256 : RASTER_W;
  screenEl.height = settings.crop ? 192 : RASTER_H;
  screenCtx.imageSmoothingEnabled = false;
  imageData = screenCtx.createImageData(screenEl.width, screenEl.height);
  pixels32 = new Uint32Array(imageData.data.buffer);
  // A new picture buffer is empty: the next frame is drawn in full.
  machine.invalidate();
}

function fitScreen() {
  const stage = $('stage');
  const frame = $('screen-frame');
  const availW = Math.max(60, stage.clientWidth - 10);
  const availH = Math.max(45, stage.clientHeight - 10);
  const ar = screenEl.width / screenEl.height;
  let w = availW;
  let h = w / ar;
  if (h > availH) { h = availH; w = h * ar; }
  const zoom = zoomLevel;
  stage.classList.toggle('zoomed', zoom > 1);
  frame.style.width = Math.floor(w * zoom) + 'px';
  frame.style.height = Math.floor(h * zoom) + 'px';
  clampPan();
  applyPan();
}

// How far the picture may be dragged before its edge comes inside the stage.
function panLimit() {
  const stage = $('stage');
  const frame = $('screen-frame');
  if (!(zoomLevel > 1)) return { x: 0, y: 0 };
  return {
    x: Math.max(0, (frame.offsetWidth - stage.clientWidth) / 2),
    y: Math.max(0, (frame.offsetHeight - stage.clientHeight) / 2)
  };
}

function clampPan() {
  const limit = panLimit();
  pan.x = Math.max(-limit.x, Math.min(limit.x, pan.x));
  pan.y = Math.max(-limit.y, Math.min(limit.y, pan.y));
}

function applyPan() {
  const frame = $('screen-frame');
  frame.style.transform = pan.x || pan.y
    ? 'translate(' + Math.round(pan.x) + 'px,' + Math.round(pan.y) + 'px)'
    : '';
}

function setZoom(level) {
  zoomLevel = level;
  pan.x = 0;
  pan.y = 0;
  fitScreen();
}

function stepZoom(up) {
  const zoom = zoomLevel;
  const steps = up ? ZOOM_STEPS : ZOOM_STEPS.slice().reverse();
  for (const step of steps) {
    if (up ? step > zoom + 0.01 : step < zoom - 0.01) { setZoom(step); return; }
  }
}

function applyScanlines() {
  const w = screenEl.width;
  const h = screenEl.height;
  for (let y = 1; y < h; y += 2) {
    const off = y * w;
    for (let x = 0; x < w; x++) {
      const v = pixels32[off + x];
      const r = ((v & 0xff) * 184) >> 8;
      const g = (((v >> 8) & 0xff) * 184) >> 8;
      const b = (((v >> 16) & 0xff) * 184) >> 8;
      pixels32[off + x] = (0xff000000 | (b << 16) | (g << 8) | r) >>> 0;
    }
  }
}

function present() {
  // A static screen — most of an arcade adventure — is already on the canvas:
  // neither the 139,776 pixels nor handing them over is worth doing again.
  if (!machine.present(pixels32, settings.crop)) return false;
  if (settings.scanlines) applyScanlines();
  screenCtx.putImageData(imageData, 0, 0);
  return true;
}

// -------------------------------------------------------------------- audio
// The sound card is started again whenever it is not running: iOS suspends it
// when the page goes away and with the ringers off, and gives it a state of its
// own while it is interrupted, and a graph left in either plays nothing at all.
// Asking every time costs nothing while it is running.
//
// A card is made by a tap and never by a timer. iOS starts a card made outside a
// gesture asleep, and only a tap wakes it — so a card the loop makes is a card
// that is never heard again, and a game with no sound at all however it writes
// the speaker. The coalescing timer of the loop only asks a card that is already
// there to come back; every button, the stick and the picture make it.
let lastAudioTry = 0;

/** The card's own rate, so the machine makes a sample for every one it pulls. */
function noteCardRate() {
  if (!audio.ctx) return;
  machine.sampleRate = audio.ctx.sampleRate;
  machine.tsPerSample = 3500000 / audio.ctx.sampleRate;
}

/** Start the sound: a tap's way in, since iOS gives a page sound only from one. */
function ensureAudio() {
  if (audio.ctx && audio.ctx.state === 'running') return;
  audio.start().then(noteCardRate).catch(() => {});
}

/** Ask a card that is already made to come back, from the loop: it makes none. */
function resumeAudio() {
  if (!audio.ctx || audio.ctx.state === 'running') return;
  audio.start().then(noteCardRate).catch(() => {});
}

// ---------------------------------------------------------------- the loop
let rafId = 0;
// One 48K frame: 69888 T-states at 3.5 MHz, which is 50.08 Hz. Running at
// exactly this keeps the sound and the picture in step, instead of the picture
// slowly getting ahead of a sound card that is fed 48,000 samples a second.
const FRAME_MS = 69888 / 3500;
// The most of the clock the machine may owe after a late animation frame: a
// quarter of a second, which the animation frames after it pay back. A wait
// longer than this is no late animation frame but the page itself held up, and
// it is a stop of the machine rather than a debt it owes (see step).
const MAX_DEBT = FRAME_MS * 12;
// The most the card's queue may hold before the oldest of it is dropped: the
// cushion of 280 ms it is primed with in audio.js, which is the debt above and
// a pull of 1,024 samples (21 ms at 48 kHz) more, and a pull of the card that
// is taken from it before another is filled. Sound a third of a second behind
// the picture is not the seconds that are worse, and a sample dropped here and
// there is heard as nothing.
const MAX_QUEUE_MS = 350;
// The machine's clock is the phone's own: a frame is run for every FRAME_MS it
// has run in, and the sound is made for that clock alone. The card's queue is
// the card's own to keep — a pull that runs it dry puts the cushion back in
// audio.js, and a queue over MAX_QUEUE_MS is trimmed there — so the machine is
// never slowed to chase it: a clock nudged to hold a queue runs the game slow
// and flattens its tune, and makes fewer samples a second than the card asks
// for, which drains the queue it was meant to fill.
// Frames run and time spent per second of play: the MENU shows both, so a game
// that stutters says whether the phone is the limit or something else is.
const speed = { frames: 0, busy: 0, start: 0, hz: 0, load: 0 };
let drawerOpen = false;
let presentCount = 0;

// The animation frames the browser delivers: one turn of the clock each, with
// the next one asked for at once. The moment is the one the turn runs at, on
// the timer's own clock, and not the moment the frame was made: an animation
// frame's time is its frame's, which is a hair earlier than its callback, and a
// timer that compared that with its own found the frame due before the frame
// had run, and ran it in its place — two frames in one turn and none in the
// next, which is a walk that jumps.
function loop() {
  rafId = requestAnimationFrame(loop);
  step(performance.now(), false);
}

// iOS can stop calling animation frames while the page is still on screen, and
// the picture then sits exactly as it was and the sound card is given nothing:
// the queue runs dry in its cushion of 280 ms and the tune breaks up, which is a
// game that has stopped playing to the ear however it is running on the screen.
// A timer stands in for the animation frames meanwhile: it turns the clock for
// every frame the machine is owed and no animation frame has brought, at the
// machine's own fifty frames a second, so the game keeps playing and the card
// keeps being fed. A timer that fires while animation frames arrive on time
// finds the clock less than a frame old and does nothing, so it costs a
// subtraction and no frame — and a machine that is paused, or whose page was
// put away, is left alone.
function watchFrame() {
  if (!running || paused) return;
  const now = performance.now();
  if (now - lastFrame < FRAME_MS) return;
  debug.watch();
  step(now, true);
}

// One turn of the clock, from an animation frame or from the timer that stands
// in for them.
function step(now, byTimer) {
  // The live line over the picture is written a few times a second, whatever
  // the machine is doing, since it says that the machine is paused as well.
  if (now - lastHudAt > 250) {
    lastHudAt = now;
    updateHud();
  }
  pollGamepad();
  if (!running) { loseHere(now); return; }
  if (paused) { loseHere(now); return; }

  tickSchedule();
  sweepPointers();

  // The machine is clocked by real time rather than by how much sound is
  // queued: iOS stops and restarts an audio graph on its own (an interrupted
  // session, the silent switch), and a machine that waits for it freezes for
  // as long as it takes, while a full buffer turns into seconds of delay.
  // A late animation frame is time the machine is owed, not time to throw
  // away: a callback that arrives 90 ms after the last one (a hitch the phone
  // makes a few times a second) is followed by the frames it waited for, paid
  // back over the next few ticks. Keeping only three frames of it here loses
  // the rest of the hitch for good, and a machine given 95% of the clock runs
  // at 47 frames a second and makes the card 95% of the samples it pulls, which
  // is a tune that breaks up and a game that plays slow.
  // A timer's turn and an animation frame's are taken on the same clock as
  // they run, so one never finds the other's moment behind it: a clock set
  // back counts the same moment twice, and the machine then makes a sample and
  // more for every second the card pulls, so the queue fills to where it is
  // trimmed and the samples dropped are heard as a crack. The clock only goes
  // forward, and the guard keeps a hair of a clock that stood still at nought.
  const wait = now - lastFrame;
  // A wait longer than the most the loop keeps is no late animation frame: the
  // page itself was held up — iOS stopped calling animation frames and the
  // timer with them, or a spell of the app's own work held the thread — and
  // the machine did not run in it at all. It is no second of play, as a pause
  // is none, and read as one it leaves the machine short of its own fifty for
  // good: the report read 72.6 frames lost at a gap over 12 frames, 49.2
  // frames a second of the 50.1 it owes, 852 samples a second fewer than the
  // card asks for, a queue that drained to a cushion put back 75 times and two
  // pulls that cracked 1,013 samples wide. The page held up is a stop of the
  // machine instead: what the machine owed before the hold goes with the
  // stops, the clock starts again from this turn, and what the card has queued
  // is emptied with its cushion put back, so from here the machine's own fifty
  // and the card's samples are in step.
  // The time the machine ran in this turn, which is none of it in the spell the
  // page was held up for.
  let dt = 0;
  if (wait > MAX_DEBT) {
    dropOwed();
    debug.held(wait);
    debug.idle();
    lastFrame = now;
    resetSpeed();
    audio.flush();
  } else {
    if (now > lastFrame) lastFrame = now;
    dt = Math.max(0, wait);
    frameAcc += dt;
  }

  const t0 = performance.now();
  let frames = 0;
  while (frameAcc >= FRAME_MS && frames < 3) {
    machine.runFrame();
    tickFrameWaiters();
    frameAcc -= FRAME_MS;
    frames++;
  }
  // A frame still owed after three is a machine behind the clock: the picture
  // falls further behind the sound with every animation frame from here on.
  const behind = frameAcc >= FRAME_MS;
  // What the machine is owed it is paid over the next few animation frames, not
  // dropped: a machine that loses a hundredth of its frames a second makes a
  // hundredth of the sound it should, and the card then runs dry. Only a phone
  // that cannot keep up at all would never pay the debt back, so a quarter of a
  // second of it is all that is kept.
  if (frameAcc > MAX_DEBT) {
    debug.drop((frameAcc - MAX_DEBT) / FRAME_MS, 'backlog');
    frameAcc = MAX_DEBT;
  }

  // A load is the CPU waiting for edges the tape already holds: while the ROM
  // is in its loader the machine goes at whatever speed the phone can give, so a
  // load that took a minute in 1982 takes a second or so. The racing ends with
  // the load itself — the tape runs out, or the ROM leaves its loader — and a
  // game sitting in a loop of its own is not at the loader's address at all, so
  // nothing is raced behind its back.
  let warped = 0;
  // The time the race took, which is no second the machine ran in: a load is
  // raced at the phone's own speed, so those frames are not play and the time
  // they took is not part of the machine's own fifty a second.
  let raced = 0;
  if (machine.loading) {
    warping = true;
    const from = performance.now();
    const until = from + 15;
    do {
      machine.runFrame();
      tickFrameWaiters();
      warped++;
    } while (machine.loading && warped < 1000 && performance.now() < until);
    warping = false;
    raced = performance.now() - from;
    // The clock the next turn is measured from is moved past the race: left
    // where this turn began, the next turn would be given the race's time as
    // well and pay it to the machine, running the frames and writing the
    // samples of a load that was never played — which fills the queue to where
    // it is trimmed, and the report reads the machine as making more samples a
    // second than the card asks for, when it was the race that made them.
    lastFrame += raced;
    // The sound is made for the play clock, not for the warp: start again
    // from what the machine produces from now on.
    audio.flush();
    // A load raced at the phone's speed is no second of the machine's own play
    // either, so it is not counted as the speed the machine runs at.
    resetSpeed();
  }

  // The sound follows the machine; anything more than MAX_QUEUE_MS queued is
  // dropped, so what is heard stays with what is seen. Whether the card is
  // running is counted with the time the machine played: iOS takes the sound
  // away for a call or another app, and the machine goes on making samples
  // that nothing is heard through until it is given back.
  audio.notePlay(audio.running, dt);
  if (audio.running) audio.trim(audio.sampleRate * MAX_QUEUE_MS / 1000);
  else if (now - lastAudioTry > 1000) {
    // A suspended sound card plays nothing, and it comes back on a tap: it is
    // asked again once a second so the game is not left silent for good. The
    // card itself is never made here: a card the loop makes is one iOS starts
    // asleep, and one that only a tap can wake (see ensureAudio).
    lastAudioTry = now;
    resumeAudio();
  }

  let drawn = false;
  let covered = false;
  if (frames || warped) {
    // The menu covers the picture almost completely, so a quarter of the frames
    // are drawn while it is open: enough to keep the strip beside it alive, and
    // it leaves the phone free for the menu itself.
    presentCount++;
    if (!drawerOpen || (presentCount & 3) === 0) {
      drawn = present();
      updateTapeChip();
    } else {
      covered = true;
    }
  }
  if (machine.tapeWanted) tapeHint();
  const busy = performance.now() - t0;
  // The race is no second of play: the report measures the next gap from the
  // race's end, and the machine's next second from there too, so a load is
  // neither time the machine ran in nor time the card was asked for sound in.
  debug.record(now, busy, frames, warped, drawn, covered, behind, byTimer, raced);
  // The second of play the report's history and the live line are read from:
  // how many samples the machine has made so far, and how far ahead of the card
  // its queue is at this turn.
  const queueMs = audio.ctx ? audio.buffered() * 1000 / audio.sampleRate : 0;
  debug.second(made.count, queueMs, audio.running);
  updateSpeed(busy, frames, now + raced);
}

// The machine is not running — it is paused, or it has not booted yet — so the
// frames the clock still owed it are never run: they are the samples the card
// is not given, and they are counted with the rest, since a machine that runs
// short of its own fifty a second is read from the frames it did run. The wait
// itself is left out of the report's play time, since a paused machine is not
// a phone that is too slow.
function loseHere(now) {
  if (now > lastFrame) lastFrame = now;
  dropOwed();
  debug.idle();
}

// The frames still owed when the machine stops: they go with the pause, the boot
// or the page held up, and the report counts them so a run that lost frames
// says where.
function dropOwed() {
  if (frameAcc > 0) debug.drop(frameAcc / FRAME_MS, 'stop');
  frameAcc = 0;
}

function updateSpeed(busy, frames, now) {
  speed.frames += frames;
  speed.busy += busy;
  if (!speed.start) speed.start = now;
  const span = now - speed.start;
  if (span < 1000) return;
  // The frames are counted over the second they were run in: a machine that sat
  // still at a pause is not a machine running at one hertz, so the wait that has
  // just ended is left out of it rather than divided into the frames before it.
  speed.hz = speed.frames * 1000 / span;
  speed.load = speed.busy * 100 / span;
  speed.frames = 0;
  speed.busy = 0;
  speed.start = now;
  writeSpeedLine();
}

// No second of the machine's own time is being counted, so the frames before it
// are not the ones the next second is measured over: they are dropped with the
// time they were run in, and the next second starts when the machine does.
function resetSpeed() {
  speed.frames = 0;
  speed.busy = 0;
  speed.start = 0;
}

// The line under the machine is written from the last second that the machine
// ran, so the menu shows the speed at once instead of after a second of having
// the drawer open.
function writeSpeedLine() {
  const hint = $('speed-hint');
  if (!hint) return;
  if (!speed.hz) { hint.textContent = ''; return; }
  let text = 'Speed: ' + speed.hz.toFixed(1) + ' Hz, '
    + Math.round(speed.load) + '% of the clock in use'
    + (speed.load > 90 ? ' — the phone is the limit' : '');
  // A machine that has stopped sits in one small loop; where it is says which
  // routine the game is waiting in, if it ever stops again.
  if (machine.loopAt >= 0) text += ' · waiting at 0x' + hex4(machine.loopAt);
  // What the stick is sending, and the ports the game has read since it started:
  // a game that ignores the stick is either not being given it, or asking for it
  // somewhere the emulator does not answer, and this says which.
  text += ' · stick ' + hex2(machine.kempston);
  const ports = [];
  for (const [p, v] of machine.inPorts) ports.push(hex4(p) + '=' + hex2(v));
  text += ports.length ? ' · ports read ' + ports.join(' ') : ' · no port read yet';
  // The keys the app itself is holding down on the machine, which is what a stick
  // left pressed — or a latched SHIFT — would show up as.
  const held = new Set([...kb.locked, ...kb.sticky, ...kb.extra, ...kb.down]);
  text += ' · keys ' + (held.size ? Array.from(held).join(' ') : 'none');
  hint.textContent = text;
}

function hex2(v) {
  const s = (v & 0xff).toString(16).toUpperCase();
  return (s.length < 2 ? '0' : '') + s;
}

function hex4(v) {
  const s = v.toString(16).toUpperCase();
  return '0000'.slice(s.length) + s;
}

// Stopping and starting the machine from one place: a machine started again has
// its clock, its sound and the wake lock put back in order whichever did it.
function setPaused(flag) {
  // The time the machine is stopped in is no second of play: the report counts
  // its rates over the time the machine ran, so the pause is counted apart.
  if (flag && !paused) pausedAt = performance.now();
  else if (!flag && paused && pausedAt) {
    debug.stopped(performance.now() - pausedAt);
    pausedAt = 0;
  }
  paused = flag;
  $('btn-pause').textContent = flag ? 'RESUME' : 'PAUSE';
  // A finger on the stick when the machine stops is not still there when it
  // starts again: a direction held through a pause would run the player off on
  // his own, with every key that follows arriving shifted.
  releaseControls();
  if (flag) return;
  lastFrame = performance.now();
  dropOwed();
  // The pause is no second of play, and neither is the time the page was away:
  // the report counts its rates over the time the machine ran, so the wait that
  // has just ended is left out of it rather than read as a phone too slow.
  debug.idle();
  resetSpeed();
  // iOS suspends the sound while the page is away, and the samples are made for
  // its clock, so the audio is started again and what was queued is dropped.
  ensureAudio();
  audio.flush();
  requestWakeLock();
  present();
  updateHud();
}

// ------------------------------------------------------------- boot and roms
function romsReady() {
  return !!(rom48 || rom128);
}

function bootMachine() {
  // No ROM of the emulator's own stands in for a Sinclair ROM: a machine with
  // none imported holds a page of zeroes, which is a blank screen with a white
  // border, and the banner says which ROM to import. Each machine then runs what
  // was imported for it: the 48K its 48 BASIC, and the 128 its editor and menu,
  // whose second chip is that same 48 BASIC.
  //
  // A machine that boots starts fitted: a picture left zoomed from the one before
  // it would hide most of this one's screen.
  if (zoomLevel !== 1) setZoom(1);
  machine.setROMs(rom48, rom128);
  machine.setMachine(settings.model);
  machine.updatePages();
  kb.matrixRow();
  running = true;
  paused = false;
  lastFrame = performance.now();
  dropOwed();
  // The wait before a boot — a ROM read, the library written to the store, a
  // moment in the menu — is no second the machine ran in: left in the report's
  // play time, the rates it counts are that much short of the machine's own
  // fifty, and a phone that is keeping up is read as the limit. The gap between
  // animation frames is measured from the last one before the boot as well, which
  // reads as one frame that came a moment too late.
  debug.idle();
  resetSpeed();
  updateModelUI();
  updateBanner();
  present();
  requestWakeLock();
}

function updateBanner() {
  const banner = $('banner');
  if (rom48Bad) {
    // Say why the machine is not at a BASIC prompt, so the wrong half of a 128K
    // ROM is not mistaken for a broken emulator.
    banner.textContent = 'The 48K ROM slot holds the 128K editor ROM, which has no BASIC. '
      + 'Import the 32 KB 128K file, whose second half is the 48 BASIC ROM, '
      + 'or a 16 KB 48 BASIC ROM in MENU → Boot ROMs.';
    banner.classList.remove('hidden');
    fitScreen();
    setTimeout(() => { banner.classList.add('hidden'); fitScreen(); }, 12000);
  } else if (!romsReady()) {
    banner.textContent = 'No boot ROM — the machine is blank until a 48K or 128K ROM is imported in MENU → Boot ROMs';
    banner.classList.remove('hidden');
    setTimeout(() => {
      banner.classList.add('hidden');
      fitScreen();
    }, 6000);
  } else if (!machine.tape.inserted) {
    banner.textContent = 'Load a tape or snapshot from the menu';
    banner.classList.remove('hidden');
    setTimeout(() => {
      if (!machine.tape.inserted) banner.classList.add('hidden');
      fitScreen();
    }, 4000);
  } else {
    banner.classList.add('hidden');
  }
  fitScreen();
}

// Both ROMs of either machine are 16 KB images: ROM 1 is 48 BASIC, which the 48K
// runs and the 128 keeps as its second chip, and ROM 0 is the 128's editor and
// menu. A 128's set comes as two files, so a pick of both fills both slots, and
// one 32 KB file holds the same pair with ROM 0 first.
const ROM_SIZE = 16384;

// Which chip an image is. Its own words say it where they say anything; a ROM
// whose words say nothing — a translated one, or one whose messages were taken out
// — is placed by its name, and one that says nothing either way goes in the slot
// whose IMPORT was tapped.
function romSlotOf(name, bytes) {
  const kind = romKind(bytes);
  if (kind === '128') return 0;
  if (kind === '48') return 1;
  const lower = String(name || '').toLowerCase();
  if (/128|editor|menu|[-_]0\./.test(lower)) return 0;
  return null;
}

async function importROMs(files, which) {
  if (!files || !files.length) return;
  const fallback = which === 'rom128' ? 0 : 1;
  const placed = [];
  try {
    for (const file of files) {
      const buf = new Uint8Array(await file.arrayBuffer());
      if (buf.length === ROM_SIZE * 2) {
        // ROM 0 first, as the 32 KB file keeps the pair.
        placed.push({ at: 0, bytes: buf.slice(0, ROM_SIZE) });
        placed.push({ at: 1, bytes: buf.slice(ROM_SIZE) });
      } else if (buf.length === ROM_SIZE) {
        const slot = romSlotOf(file.name, buf);
        placed.push({ at: slot === null ? fallback : slot, bytes: buf.slice() });
      } else {
        toast(file.name + ': a boot ROM is 16 KB, or 32 KB with both');
      }
    }
    for (const part of placed) {
      if (part.at === 0) {
        rom128 = part.bytes;
        rom128Bad = false;
        await store.kvSet('rom128', rom128);
      } else {
        rom48 = part.bytes;
        rom48Bad = false;
        await store.kvSet('rom48', rom48);
      }
    }
    if (!placed.length) return;
    updateRomUI();
    bootMachine();
    toast(placed.length > 1
      ? 'Both boot ROMs imported — ROM 0 and ROM 1'
      : 'Boot ROM imported into ROM ' + placed[0].at);
  } catch (err) {
    showError(err.message || 'Could not import that ROM');
  }
}

// What a slot holds, as its own words say it is: a slot that holds the other
// chip than the one it is named for says so, since the two parts of a set are
// alike in size and only their words tell them apart.
function romStatus(rom) {
  if (!rom) return null;
  const kind = romKind(rom);
  if (kind === '128') return 'imported · 128 editor';
  if (kind === '48') return 'imported · 48 BASIC';
  return 'imported · its words say nothing';
}

function updateRomUI() {
  const a = $('rom48-status');
  const b = $('rom128-status');
  // ROM 1 is the 48 BASIC a 48K runs, and a 128's second chip; ROM 0 is the
  // 128's editor and menu, which a 48K machine has no slot for. The emulator
  // brings no ROM of its own, so a slot nothing was imported into is empty.
  a.textContent = romStatus(rom48)
    || (rom48Bad ? 'the 128 editor ROM — ROM 1 needs 48 BASIC' : 'none imported');
  a.classList.toggle('ok', !!rom48);
  b.textContent = romStatus(rom128)
    || (rom128Bad ? 'the 48 BASIC ROM — ROM 0 needs the 128 editor' : 'none imported');
  b.classList.toggle('ok', !!rom128);
  $('btn-unload-roms').classList.toggle('hidden', !romsReady() && !rom48Bad && !rom128Bad);
}

function unloadROMs() {
  rom48 = null;
  rom128 = null;
  rom48Bad = false;
  rom128Bad = false;
  store.kvDel('rom48').catch(() => {});
  store.kvDel('rom128').catch(() => {});
  bootMachine();
  toast('Boot ROMs unloaded — the machine is blank until a ROM is imported');
}

// ------------------------------------------------------------ tape and games
function updateTapeUI() {
  const info = $('tape-info');
  if (!machine.tape.inserted) {
    info.textContent = 'No tape inserted';
  } else {
    const mb = (machine.tape.size / 1024).toFixed(0);
    info.textContent = machine.tape.name + ' · ' + machine.tape.format + ' · ' + mb + ' KB';
  }
  updateTapeChip();
}

function updateTapeChip() {
  const chip = $('tape-chip');
  if (!machine.tape.inserted) { chip.classList.add('hidden'); return; }
  chip.classList.remove('hidden');
  // This runs for every frame the machine runs, so the bar and the playing dot
  // are only touched when they change: writing the width 50 times a second
  // started a new CSS transition on every frame.
  const pct = Math.round(machine.tape.progress() * 100);
  if (pct !== updateTapeChip.pct) {
    updateTapeChip.pct = pct;
    $('tape-fill').style.width = pct + '%';
  }
  if (machine.tape.playing !== updateTapeChip.playing) {
    updateTapeChip.playing = machine.tape.playing;
    chip.classList.toggle('playing', machine.tape.playing);
  }
}

// A game that loads a later part from its tape sits in the ROM waiting for one
// that is not inserted: nothing on screen says so, so the person is told.
let tapeHintShown = false;

function tapeHint() {
  if (tapeHintShown) return;
  tapeHintShown = true;
  toast('The game is waiting for a tape — load its .tap or .tzx in MENU → Games library');
}

function updateModelUI() {
  const chip = $('btn-model');
  chip.textContent = machine.is128 ? '128K' : '48K';
  for (const btn of document.querySelectorAll('#seg-model button')) {
    btn.classList.toggle('active', Number(btn.dataset.model) === settings.model);
  }
  $('model-hint').textContent = romsReady()
    ? 'Your imported ROM runs both machines. The 128K machine also has its AY sound chip.'
    : 'No ROM is imported, so the machine is blank. Import a 48K or 128K ROM for BASIC and tape loading.';
  syncKbHint();
}

// A game picked in the Files app and one picked in the library differ only in
// where their bytes come from: both are inserted through playGame.
async function loadGame(file) {
  let bytes;
  try {
    bytes = new Uint8Array(await file.arrayBuffer());
  } catch (err) {
    toast('Could not read that file');
    return;
  }
  await playGame(file.name, bytes);
}

// A game maker's own editor is named on its tape as well as in its file's name:
// the first header of a TAP holds the ten characters of its program's name, so a
// tape called anything at all is still known for what it loads.
function tapHeaderName(bytes) {
  if (!bytes || bytes.length < 16 || bytes[2] !== 0x00) return '';
  let name = '';
  for (let i = 4; i < 14; i++) {
    const c = bytes[i] & 0x7f;
    name += c >= 32 && c < 128 ? String.fromCharCode(c) : ' ';
  }
  return name.trim();
}

// A tape that holds a program written for the 128 itself — a game maker's own —
// runs in 128 BASIC, and every other tape is a 48K game's, whose program runs in
// 48 BASIC: on a 128 the two are picked from different bars of its menu.
let tape128 = false;

async function playGame(name, bytes) {
  // A game starts fitted: a picture left zoomed from the last one would hide
  // most of the new game.
  if (zoomLevel !== 1) setZoom(1);
  if (!rom48 && !(machine.is128 && rom128)) {
    toast(rom48Bad
      ? 'The 48K ROM is the 128K editor ROM — import 48 BASIC to load games'
      : 'Import a 48 BASIC ROM (MENU → Boot ROMs) to load games');
    return;
  }
  const ext = name.toLowerCase().split('.').pop();
  currentGame = name.replace(/\.[^.]+$/, '');

  // A 128 runs its own editor ROM's menu and its Tape Loader: with only a 48
  // BASIC ROM imported the machine boots a page of zeroes, which has no loader,
  // so nothing would come of a tape. A snapshot carries its own machine instead.
  if (ext === 'tap' || ext === 'tzx') {
    if (machine.is128 && !rom128) {
      toast('Import the 32 KB 128K ROM (MENU → Boot ROMs) to load games on a 128K');
      return;
    }
    try {
      if (ext === 'tap') machine.tape.loadTAP(bytes, name);
      else machine.tape.loadTZX(bytes, name);
    } catch (err) {
      toast(err.message || 'That tape image could not be read');
      return;
    }
    await store.kvSet('tape', { name, bytes });
    tapeHintShown = false;
    updateTapeUI();
    closeDrawer();
    toast('Tape inserted — loading as it did from cassette');
    // A game maker's own editor — AGD's — is typed at as much as played: its
    // keys are put up under the picture as soon as it is loaded, and stay there.
    // Its program, and the other programs written for the 128 itself, run in 128
    // BASIC; a tape that says nothing of the kind is a 48K game's, and 48 BASIC
    // is what loads it on a 128.
    const header = ext === 'tap' ? tapHeaderName(bytes) : '';
    tape128 = /agd/i.test(name) || /agd/i.test(header);
    if (tape128) showKeyboard(true);
    autoLoadTape();
    return;
  }

  if (ext === 'sna') {
    try {
      if (bytes.length >= 27 + 49152 + 4 + 5 * 16384) {
        if (!rom128) { toast('This is a 128K snapshot; import the 128K ROM first'); return; }
        machine.is128 = true;
        settings.model = 128;
        machine.setMachine(128);
      } else {
        machine.is128 = settings.model === 128 && !!rom128;
        machine.setMachine(machine.is128 ? 128 : 48);
      }
      loadSNA(machine, bytes);
    } catch (err) {
      toast(err.message || 'That snapshot could not be read');
      return;
    }
    closeDrawer();
    afterSnapshot();
    return;
  }

  if (ext === 'z80') {
    try {
      loadZ80(machine, bytes);
    } catch (err) {
      toast(err.message || 'That snapshot could not be read');
      return;
    }
    closeDrawer();
    afterSnapshot();
    return;
  }

  toast('Use a .tap, .tzx, .sna or .z80 file');
}

function afterSnapshot() {
  audio.flush();
  // A snapshot carries no keyboard and no tape of its own: a key or a SHIFT lock
  // left down while it was picked, and a tape a game before it left running,
  // would both be read as part of this one — the tape driving the EAR bit of port
  // 0xFE while the player presses nothing at all.
  kb.clear();
  syncKeyVisuals();
  releaseControls();
  machine.tape.stop();
  // A snapshot carries the machine it was made on: the machine type shown in the
  // menu is the one that is running, not the one picked before it.
  settings.model = machine.is128 ? 128 : 48;
  updateModelUI();
  updateTapeUI();
  present();
  toast('Snapshot loaded — ' + currentGame);
}

// -------------------------------------------------------------- games library
// A folder of games is imported once and kept in IndexedDB, so a game is loaded
// by name from the library instead of through the Files app every time.
const GAME_EXTS = ['tap', 'tzx', 'sna', 'z80'];
// The game the emulator comes with is built from its project by the game
// maker's own engine (js/shipped.js), so its tape and its two snapshots are the
// ones that engine makes now rather than an older export: an older export kept
// the bugs that engine had — the sprites off the picture for a frame at a time,
// and a tune that was sharp and chopped — and a library or a tape that holds one
// is built again. They are kept in the library, so the game is picked from the
// list like any other: one that is already there, by its name, is replaced
// rather than doubled, since the game built now is no longer the size the older
// export was.
const SHIPPED_NAMES = ['chick-in-heaven.tap', 'chick-in-heaven.z80', 'chick-in-heaven.sna'];

// The game's three files, built once for the page: the game maker's engine is
// brought in only when the game is asked for, so a page that never imports it
// does not carry it.
async function shippedFiles() {
  const { buildShippedGames } = await import('./shipped.js');
  return buildShippedGames();
}
// A long list is narrowed with the search box rather than scrolled: every row is
// a few elements, and a phone redraws them on each letter typed.
const LIBRARY_MAX_ROWS = 60;

let library = [];
let importing = false;

function gameExt(name) {
  const m = /\.([a-z0-9]+)$/i.exec(name || '');
  return m ? m[1].toLowerCase() : '';
}

function formatSize(bytes) {
  if (bytes >= 1024 * 1024) return (bytes / (1024 * 1024)).toFixed(1) + ' MB';
  return Math.max(1, Math.round(bytes / 1024)) + ' KB';
}

async function refreshGameList() {
  try {
    library = await store.listGames();
  } catch (err) {
    library = [];
  }
  library.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));
  renderGameList();
}

function renderGameList() {
  const list = $('game-list');
  const info = $('game-info');
  const query = $('game-search').value.trim().toLowerCase();
  const shown = query
    ? library.filter((g) => g.name.toLowerCase().indexOf(query) >= 0)
    : library;
  list.innerHTML = '';
  // Nothing to remove is nothing to offer.
  $('btn-clear-games').classList.toggle('hidden', !library.length);

  if (!library.length) {
    info.textContent = 'No games in the library — import a folder or some files';
    return;
  }
  const total = library.reduce((n, g) => n + (g.size || 0), 0);
  info.textContent = (library.length === 1 ? '1 game · ' : library.length + ' games · ')
    + formatSize(total) + (query ? ' · ' + shown.length + ' found' : '');
  if (query && !shown.length) {
    const none = document.createElement('div');
    none.className = 'tape-info';
    none.textContent = 'No game matches “' + $('game-search').value.trim() + '”';
    list.appendChild(none);
    return;
  }

  for (const rec of shown.slice(0, LIBRARY_MAX_ROWS)) {
    const row = document.createElement('div');
    row.className = 'state-item';
    // Choosing a game is one tap on its row, and it loads straight away, as
    // picking a file does: the buttons on the row do their own thing instead.
    row.addEventListener('click', (e) => {
      if (e.target.closest && e.target.closest('button')) return;
      playLibraryGame(rec);
    });
    // One game is in the library three times over — a tape and two snapshots —
    // and the three are the same name three times: the name is shown without its
    // extension and the format takes the size's place, since the format is what
    // tells them apart. The size is on the row's own title instead.
    const ext = gameExt(rec.name);
    const name = document.createElement('span');
    name.className = 'state-name';
    name.textContent = ext ? rec.name.slice(0, -ext.length - 1) : rec.name;
    name.title = rec.name + ' · ' + formatSize(rec.size || 0);
    const format = document.createElement('span');
    format.className = 'game-format';
    format.textContent = ext ? '.' + ext.toUpperCase() : formatSize(rec.size || 0);
    const load = document.createElement('button');
    load.className = 'chip';
    load.textContent = 'LOAD';
    load.addEventListener('click', () => playLibraryGame(rec));
    const del = document.createElement('button');
    del.className = 'chip';
    del.textContent = 'DELETE';
    del.addEventListener('click', () => removeLibraryGame(rec));
    row.appendChild(name);
    row.appendChild(format);
    row.appendChild(load);
    row.appendChild(del);
    list.appendChild(row);
  }

  if (shown.length > LIBRARY_MAX_ROWS) {
    const more = document.createElement('div');
    more.className = 'tape-info';
    more.textContent = (shown.length - LIBRARY_MAX_ROWS) + ' more — search to narrow the list';
    list.appendChild(more);
  }
}

async function playLibraryGame(rec) {
  let buf;
  try {
    buf = await store.getGameBytes(rec.id);
  } catch (err) {
    toast('Could not read that game');
    return;
  }
  if (!buf) {
    toast('That game is gone from the library — import it again');
    refreshGameList();
    return;
  }
  await playGame(rec.name, new Uint8Array(buf));
}

async function removeLibraryGame(rec) {
  try {
    await store.deleteGame(rec.id);
  } catch (err) { /* the row goes anyway */ }
  refreshGameList();
}

// Emptying the library is one tap away from the list and the games are only on
// this device, so it is asked for twice, the second tap within a few seconds.
let clearArmed = false;
let clearTimer = 0;

function disarmClear() {
  clearArmed = false;
  clearTimeout(clearTimer);
  $('btn-clear-games').textContent = 'REMOVE ALL GAMES';
}

async function clearLibrary() {
  if (!library.length) return;
  if (!clearArmed) {
    clearArmed = true;
    $('btn-clear-games').textContent = 'TAP AGAIN TO REMOVE ALL';
    clearTimeout(clearTimer);
    clearTimer = setTimeout(disarmClear, 6000);
    toast('Tap again to remove all ' + library.length + ' games from this device');
    return;
  }
  disarmClear();
  try {
    await store.clearGames();
  } catch (err) {
    toast('Could not clear the library');
    return;
  }
  await refreshGameList();
  toast('Games removed — the library is empty');
}

// A picked folder arrives as every file in it, its subfolders included: the
// tapes and snapshots are kept and the instructions and artwork beside them are
// left out.
async function importGames(files) {
  if (importing) { toast('Still importing the last folder'); return; }
  const picked = [];
  let skipped = 0;
  for (const file of files) {
    if (GAME_EXTS.indexOf(gameExt(file.name)) >= 0) picked.push(file);
    else skipped++;
  }
  if (!picked.length) {
    toast('No .tap, .tzx, .sna or .z80 games in that selection');
    return;
  }
  picked.sort((a, b) => a.name.localeCompare(b.name, undefined, { numeric: true }));

  let known = [];
  try {
    known = await store.listGames();
  } catch (err) {
    toast('The library needs IndexedDB, which this browser has not');
    return;
  }
  // Importing the same folder again replaces its games instead of doubling them.
  const byName = new Map();
  for (const g of known) byName.set(g.name + '|' + g.size, g);

  importing = true;
  let added = 0;
  let replaced = 0;
  let failed = 0;
  const info = $('game-info');
  for (let i = 0; i < picked.length; i++) {
    const file = picked[i];
    info.textContent = 'Importing ' + (i + 1) + ' of ' + picked.length + ' · ' + file.name;
    let buf;
    try {
      buf = await file.arrayBuffer();
    } catch (err) {
      failed++;
      continue;
    }
    const old = byName.get(file.name + '|' + buf.byteLength);
    const meta = {
      id: old ? old.id : 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: file.name,
      ext: gameExt(file.name),
      size: buf.byteLength,
      date: Date.now()
    };
    try {
      await store.putGame(meta, buf);
      byName.set(meta.name + '|' + meta.size, meta);
      if (old) replaced++; else added++;
    } catch (err) {
      failed++;
    }
  }
  importing = false;

  await refreshGameList();
  const parts = [];
  if (added) parts.push(added + (added === 1 ? ' game' : ' games') + ' imported');
  if (replaced) parts.push(replaced + ' replaced');
  if (skipped) parts.push(skipped + ' not a game');
  if (failed) parts.push(failed + ' could not be stored');
  toast(parts.join(' · ') || 'Nothing imported');
}

// The game the emulator comes with, as the engine makes it: the library's build
// of it is marked in its own store, so a game built by this code is not built
// again on every start. It is raised whenever the engine or the game's project
// with it changes the files that are built.
const SHIPPED_BUILD = 7;

/** True when two files hold the same bytes. */
function sameBytes(a, b) {
  if (a.length !== b.length) return false;
  for (let i = 0; i < a.length; i++) if (a[i] !== b[i]) return false;
  return true;
}

// A built game's files, stored in the library: one that is already there, by
// its name, takes the new bytes and keeps its id, and any copy of it an older
// build left beside it is removed, so the game is in the library once. The
// tape the machine was left holding carries the same name, and it is the same
// old export: it is given the new bytes too, so the machine loads the game the
// engine makes now.
async function storeShippedFiles(files) {
  let known = [];
  try {
    known = await store.listGames();
  } catch (err) {
    throw new Error('The library needs IndexedDB, which this browser has not');
  }
  const byName = new Map();
  for (const g of known) {
    if (!byName.has(g.name)) byName.set(g.name, []);
    byName.get(g.name).push(g);
  }
  let tape = null;
  try { tape = await store.kvGet('tape'); } catch (err) { tape = null; }
  let added = 0;
  let replaced = 0;
  let failed = 0;
  for (const file of files) {
    const olds = byName.get(file.name) || [];
    const keep = olds[0] || null;
    const meta = {
      id: keep ? keep.id : 'g' + Date.now().toString(36) + Math.random().toString(36).slice(2, 6),
      name: file.name,
      ext: gameExt(file.name),
      size: file.bytes.byteLength,
      date: Date.now()
    };
    try {
      await store.putGame(meta, file.bytes);
      if (keep) replaced++; else added++;
    } catch (err) {
      failed++;
      continue;
    }
    for (let i = 1; i < olds.length; i++) {
      try { await store.deleteGame(olds[i].id); } catch (err) { /* the copy goes anyway */ }
    }
    if (tape && tape.name === file.name) {
      let same = false;
      if (tape.bytes) {
        try { same = sameBytes(new Uint8Array(tape.bytes), file.bytes); } catch (err) { same = false; }
      }
      if (!same) {
        try {
          await store.kvSet('tape', { name: file.name, bytes: file.bytes });
          machine.tape.loadTAP(file.bytes, file.name);
          updateTapeUI();
          toast('The tape in the machine is the game built now — load it again');
        } catch (err) { /* the tape stays as it was */ }
      }
    }
  }
  return { added, replaced, failed };
}

// The game is built from its project by the game maker's own engine and kept
// in the library, so it is picked from the list like any other: one that is
// already there, by its name, is replaced rather than doubled, since the game
// built now is no longer the size an older export was.
async function importShippedGames() {
  if (importing) { toast('Still importing the last folder'); return; }
  importing = true;
  const info = $('game-info');
  info.textContent = 'Building the game the emulator comes with…';
  let files;
  try {
    files = await shippedFiles();
  } catch (err) {
    importing = false;
    info.textContent = '';
    toast('The game could not be built: ' + (err && err.message ? err.message : err));
    return;
  }
  let counts;
  try {
    counts = await storeShippedFiles(files);
  } catch (err) {
    importing = false;
    info.textContent = '';
    toast(err.message || 'The game could not be stored');
    return;
  }
  importing = false;
  try { await store.kvSet('shippedBuild', SHIPPED_BUILD); } catch (err) { /* built again next time */ }
  await refreshGameList();
  const parts = [];
  if (counts.added) parts.push(counts.added + (counts.added === 1 ? ' game' : ' games') + ' imported');
  if (counts.replaced) parts.push(counts.replaced + ' replaced');
  if (counts.failed) parts.push(counts.failed + ' could not be stored');
  toast(parts.join(' · ') || 'Nothing to import');
}

// A library left by an older export of the game is built again as soon as the
// app opens, without a tap: an older export keeps the bugs its engine had — an
// animated picture that flickers, and a tune that is sharp and chopped — and
// the library's copy is the game the engine makes now once this has run. An
// engine that cannot build the game leaves the library as it was.
async function refreshShippedGames() {
  let known = [];
  try { known = await store.listGames(); } catch (err) { return; }
  if (!known.some((g) => SHIPPED_NAMES.indexOf(g.name) >= 0)) return;
  let built = 0;
  try { built = await store.kvGet('shippedBuild'); } catch (err) { return; }
  if (built === SHIPPED_BUILD) return;
  let files;
  try {
    files = await shippedFiles();
  } catch (err) {
    return;
  }
  try {
    const counts = await storeShippedFiles(files);
    await store.kvSet('shippedBuild', SHIPPED_BUILD);
    if (counts.added || counts.replaced) await refreshGameList();
  } catch (err) { /* the library stays as it was */ }
}

// ------------------------------------------------------- typing LOAD ""
// A key is held for a few of the machine's own frames — longer than one pass of
// the ROM's keyboard scan, shorter than its repeat delay — and is then let go of:
// a key that is down and up between two of the scans is no press at all, and the
// ROM never sees it. A key typed here, a tap on the on-screen keyboard and a
// press on the phone's own one are all held for this many.
const KEY_HOLD_FRAMES = 8;

let typeQueue = [];
let typeStep = null;
let afterTyping = null;

function startTyping(steps, done) {
  typeQueue = steps.slice();
  afterTyping = done || null;
  if (!typeStep) nextTypeStep();
}

function nextTypeStep() {
  if (!typeQueue.length) {
    typeStep = null;
    if (afterTyping) {
      const fn = afterTyping;
      afterTyping = null;
      fn();
    }
    return;
  }
  const keys = typeQueue.shift();
  // The next step is read as a new press, so this one is let go of for longer
  // than it was held: too short a gap falls into the editor's own work after the
  // last character and the step is dropped, held too long and it repeats.
  typeStep = { keys, phase: 'hold' };
  for (const id of keys) kb.down.add(id);
  kb.matrixRow();
  syncKeyVisuals();
  afterFrames(KEY_HOLD_FRAMES, endKeyHold);
}

function endKeyHold() {
  if (!typeStep) return;
  for (const id of typeStep.keys) kb.down.delete(id);
  kb.matrixRow();
  syncKeyVisuals();
  typeStep.phase = 'gap';
  afterFrames(10, endKeyGap);
}

function endKeyGap() {
  typeStep = null;
  nextTypeStep();
}

// A wait counted in the machine's own frames, which is what the keys are held
// for: the loop runs up to three machine frames for one animation frame, so a key
// held for a count of animation frames is held long enough for the ROM to repeat.
const frameWaiters = [];

function afterFrames(count, fn) {
  frameWaiters.push({ left: count, fn });
}

function tickFrameWaiters() {
  for (let i = frameWaiters.length - 1; i >= 0; i--) {
    if (--frameWaiters[i].left > 0) continue;
    const fn = frameWaiters[i].fn;
    frameWaiters.splice(i, 1);
    fn();
  }
}

const schedule = [];
function after(frames, fn) {
  schedule.push({ frames, fn });
}
function tickSchedule() {
  for (let i = schedule.length - 1; i >= 0; i--) {
    if (--schedule[i].frames <= 0) {
      const fn = schedule[i].fn;
      schedule.splice(i, 1);
      fn();
    }
  }
}

function autoLoadTape() {
  ensureAudio();
  if (!basicReady()) { toast(noBasicMessage()); return; }
  machine.reset();
  audio.flush();
  present();
  // Typing before the ROM has reached its prompt lands on the boot message line
  // instead of the edit line, and ENTER then does nothing useful.
  waitForPrompt(typeLoad);
}

// A ROM someone imported is what takes the typed command and reads the tape,
// whether or not the emulator knows its words. A machine with no ROM imported
// holds a page of zeroes, which reads no keys at all, so a load typed at it
// leaves nothing on its screen at all.
function basicReady() {
  return runningRomKind() !== 'other';
}

// What the ROM in the machine's first page is: 48 BASIC carries its error
// messages, and the 128's editor ROM the words of its menu. The two are told
// apart by that text, so a 128K whose ROM slot holds the wrong half — a 48
// BASIC ROM, say — is not taken for a machine with a menu. A ROM that says
// neither is a ROM all the same: 48 BASIC of someone's own, a translated one,
// or a dump whose messages were taken out to make room. It is typed at like any
// other, and what it took of the command is read back off the screen.
let romKindOf = { rom: null, kind: 'other' };
function runningRomKind() {
  // The ROM of the slot the machine runs from, which is the first page: a 128
  // holds 48 BASIC in ROM 1 and its editor in ROM 0, and a 48K holds its own
  // 48 BASIC there.
  const rom = machine.is128
    ? (machine.romSel ? machine.rom48 : machine.rom128)
    : machine.rom48;
  if (rom !== romKindOf.rom) {
    // A slot nothing was imported into is a page of zeroes, which is no ROM and
    // no BASIC at all: no load is typed at it, since nothing there reads a key.
    let kind = 'other';
    if (rom) {
      kind = romKind(rom);
      if (kind === 'other') kind = 'custom';
    }
    romKindOf = { rom, kind };
  }
  return romKindOf.kind;
}

function noBasicMessage() {
  if (machine.is128 && runningRomKind() === '48') {
    return 'This 128K runs 48 BASIC: import the 128 editor ROM, ROM 0, in MENU → Boot ROMs for its menu and 128 BASIC';
  }
  if (machine.is128 && !rom128) {
    return 'Import the 128 editor ROM, ROM 0, in MENU → Boot ROMs to load tapes on a 128K';
  }
  return rom48Bad
    ? 'ROM 1 holds the 128 editor ROM, which is no BASIC — import 48 BASIC to load games'
    : 'Import a 48 BASIC ROM, ROM 1, in MENU → Boot ROMs to load a tape';
}

// The 128's editor ROM prints its copyright line long before the menu is drawn,
// and the ENTER is aimed at a bar of that menu: the words its bars hold are
// waited for, so the ENTER is not taken by a half-drawn screen. A bar spells its
// name on two lines — "Tape" over "Loader" — so it is looked for by the second.
function menuOnScreen() {
  const text = machine.screenText();
  return text.indexOf('Sinclair') >= 0 && text.indexOf('Loader') >= 0;
}

// Both ROMs print the copyright line as they finish: the 48 prints it last, on
// the line above the edit line it then opens, and the 128 draws its menu under
// it. That line is what says the machine is at its prompt — the edit line's own
// variables cannot: K_CUR (0x5C5B) points at the first character of the line,
// one past E_LINE (0x5C59), and a reset leaves both holding whatever the last
// game left there, so neither value says a prompt has been reached.
function editorReady() {
  if (machine.frameCount < 100) return false;
  const kind = runningRomKind();
  if (kind === 'other') return false;
  // The 128's editor ROM puts its menu up first, and 128 BASIC opens after it:
  // the copyright line comes before the menu is drawn, so the menu itself is
  // what is waited for.
  if (kind === '128') return menuOnScreen();
  // The 48 prints its copyright line last, as it opens its edit line, so the
  // line is only typed at once that message is on the screen.
  if (kind === '48') return machine.screenText().indexOf('Sinclair') >= 0;
  // A ROM of no known words — a custom 48 BASIC, or one in another language —
  // says nothing to wait for. The machine is typed at once it has stopped in one
  // small loop of its own, which is a machine waiting for a key, or once three
  // seconds have passed, by which a 48's editor is at its edit line. A command
  // it did not take is caught on the screen, so a ROM that is not at a prompt
  // is told so instead of being typed at twice.
  return machine.loopAt >= 0 || machine.frameCount >= 150;
}

function waitForPrompt(fn) {
  let tries = 0;
  const check = () => {
    if (editorReady()) { after(15, () => fn(true)); return; }
    // A machine that never reaches its prompt is not typed at: the keys would
    // only come out as the wrong characters on whatever its screen holds.
    if (++tries > 200) { fn(false); return; }
    after(5, check);
  };
  // A fresh ROM needs about two seconds to clear the screen, print its message
  // and open the edit line; keys typed before that are lost in its boot.
  after(120, check);
}

// The command is typed at the bottom of the screen, on the edit line: one the
// editor has taken is there, and one it never took is not.
function commandOnScreen() {
  const rows = machine.screenText().split('\n');
  const line = (rows[rows.length - 2] + ' ' + rows[rows.length - 1]).toUpperCase();
  return line.indexOf('LOAD') >= 0 && line.split('"').length > 2;
}

// Type LOAD "" (or pick the 128's Tape Loader) on the editor that is running
// now, then start the tape, which is what a multi-load game needs. The tape only
// starts once the command is really in the edit line: a command that was not
// taken leaves nothing to load from, and the load would silently do nothing.
function typeLoad(ready) {
  ensureAudio();
  if (!machine.tape.inserted) { toast('Insert a tape first'); return; }
  if (!basicReady()) { toast(noBasicMessage()); return; }
  if (ready === false) {
    toast('The Spectrum is not at a BASIC prompt — tap TYPE LOAD "" again');
    return;
  }
  // A latched CAPS SHIFT or SYMBOL SHIFT turns the typed command into other
  // characters and its ENTER into nothing, so the keyboard is let go of first.
  kb.clear();
  syncKeyVisuals();
  typeCommand(0);
}

// Which bar of the 128's menu has its highlight, and which is the top bar: the
// bar picked is the one bar in the box drawn in bright cyan, while the others are
// bright white. A ROM that is still drawing the menu drops a key now and then, so
// the highlight is read off the screen rather than counted in key presses.
function menuBarRow() {
  const scr = machine.screenRam();
  let picked = -1;
  let top = -1;
  for (let row = 0; row < 24; row++) {
    const attr = scr[0x1800 + row * 32 + 12];
    if (attr === 0x68) picked = row;
    if (top < 0 && (attr === 0x68 || attr === 0x78)) top = row;
  }
  return { picked, top };
}

// The 128's menu is picked with its cursor keys, and a key the ROM drops leaves
// the highlight a bar away from the one aimed at. The keys are pressed until the
// highlight is on the bar it is aimed at, which is read off the screen, and only
// then is the ENTER pressed.
function pickMenuBar(bar, done) {
  let tries = 0;
  const step = () => {
    const rows = menuBarRow();
    if (rows.picked < 0) {
      // A menu drawn another way has no highlight to read, so the keys are
      // pressed as they were: a whole turn of the five bars, then the ENTER.
      const picks = [];
      for (let i = 0; i < 5; i++) picks.push(['caps', '7']);
      picks.push(['enter']);
      startTyping(picks, () => done(bar === 0));
      return;
    }
    const target = rows.top + bar;
    if (rows.picked === target) { startTyping([['enter']], () => done(true)); return; }
    if (++tries > 12) { done(false); return; }
    const key = rows.picked < target ? ['caps', '6'] : ['caps', '7'];
    startTyping([key], () => afterFrames(2, step));
  };
  step();
}

// The command is typed, checked on the edit line, and typed again over a line
// that is cleared first when the editor dropped a key: a key that lands while
// the editor is busy with the last character is lost, and the line then holds
// part of the command. Nothing is reset for that, so a 128 in 48 BASIC — which
// 48K games need — stays in 48 BASIC.
function typeCommand(attempt) {
  // A 128 in 48 BASIC — which 48K games need — runs the 48K ROM, and the keys
  // that ask for a load are 48 BASIC's: typing the letters there gives the
  // keywords those letters stand for, DIM among them, instead of LOAD "".
  const kind = runningRomKind();
  // The 128's menu opens on its Tape Loader bar, and the bar that is picked is
  // the one the tape's program runs in: Tape Loader for a program written for
  // the 128 itself, and 48 BASIC — three bars down — for a 48K game's, which
  // cannot run in 128 BASIC at all.
  if (kind === '128' && menuOnScreen()) {
    machine.tape.rewind();
    pickMenuBar(tape128 ? 0 : 3, (picked) => {
      if (!picked) {
        toast('The 128 menu did not take the cursor keys — pick the bar by hand');
        return;
      }
      if (tape128) {
        // Tape Loader is the load itself: its ROM asks the tape for the program.
        toast('Tape Loader picked — the tape loads in 128 BASIC');
        updateTapeUI();
        return;
      }
      // 48 BASIC is only the ROM that is picked: the machine comes up at its
      // own edit line, where LOAD "" is typed as a 48K's ROM takes it, and the
      // tape then starts.
      toast('48 BASIC picked — a 48K game runs in it');
      waitForPrompt(typeLoad);
    });
    return;
  }
  const editor128 = kind === '128';
  let steps = loadSequence(editor128);
  if (attempt) {
    // CAPS SHIFT + 0 is DELETE, enough of them to empty the line it is on.
    const clear = [];
    for (let i = 0; i < 8; i++) clear.push(['caps', '0']);
    steps = clear.concat(steps);
  }
  startTyping(steps, () => {
    // The editor prints the command as it takes it, so a few of the machine's
    // frames later it is on the screen — if it was taken at all.
    afterFrames(8, () => {
      if (commandOnScreen()) { startTyping([['enter']], startTape); return; }
      if (attempt >= 2) {
        toast(kind === 'custom'
          ? 'The ROM did not take LOAD "" — it may ask for a load in its own way'
          : 'The Spectrum did not take LOAD "" — import a 48 BASIC ROM in MENU → Boot ROMs');
        return;
      }
      typeCommand(attempt + 1);
    });
  });
}

function startTape() {
  machine.tape.rewind();
  // Let the ROM take the typed command before the tape starts running, so its
  // loading routine is already listening for the pilot tone.
  afterFrames(6, () => {
    machine.tape.play(machine.z80.ts);
    updateTapeUI();
  });
}

// --------------------------------------------------------------- save states
async function saveState() {
  if (!running) { toast('Nothing is running yet'); return; }
  try {
    const state = machine.saveState();
    const now = new Date();
    const stamp = now.toLocaleDateString() + ' ' + now.toLocaleTimeString([], { hour: '2-digit', minute: '2-digit' });
    const rec = {
      id: 'st' + now.getTime().toString(36),
      name: (currentGame || 'Spectrum') + ' — ' + stamp,
      date: now.getTime(),
      machine: state.machine,
      data: JSON.stringify(state)
    };
    await store.putState(rec);
    await refreshStateList();
    toast('State saved');
  } catch (err) {
    toast('Could not save the state: ' + (err.message || err));
  }
}

async function loadState(rec) {
  try {
    const state = JSON.parse(rec.data);
    machine.loadState(state);
    // The state carries its own ROM image, so the menu keeps showing whichever
    // ROM was imported rather than adopting it.
    updateRomUI();
    updateModelUI();
    settings.model = machine.is128 ? 128 : 48;
    audio.flush();
    present();
    closeDrawer();
    toast('State loaded');
  } catch (err) {
    toast('Could not load that state');
  }
}

async function refreshStateList() {
  const list = $('state-list');
  list.innerHTML = '';
  let items = [];
  try {
    items = await store.listStates();
  } catch (err) {
    return;
  }
  items.sort((a, b) => b.date - a.date);
  if (!items.length) {
    const p = document.createElement('div');
    p.className = 'tape-info';
    p.textContent = 'No save states yet. Load a game, then save its state here.';
    list.appendChild(p);
    return;
  }
  for (const rec of items) {
    const row = document.createElement('div');
    row.className = 'state-item';
    const name = document.createElement('span');
    name.className = 'state-name';
    name.textContent = rec.name;
    const load = document.createElement('button');
    load.className = 'chip';
    load.textContent = 'LOAD';
    load.addEventListener('click', () => loadState(rec));
    const del = document.createElement('button');
    del.className = 'chip';
    del.textContent = 'DELETE';
    del.addEventListener('click', async () => {
      try { await store.deleteState(rec.id); } catch (e) { /* ignore */ }
      refreshStateList();
    });
    row.appendChild(name);
    row.appendChild(load);
    row.appendChild(del);
    list.appendChild(row);
  }
}

// -------------------------------------------------------------------- keyboard
function buildKeyboard() {
  const grid = $('kb-grid');
  grid.innerHTML = '';
  for (const row of KEYBOARD_ROWS) {
    const rowEl = document.createElement('div');
    rowEl.className = 'kb-row';
    for (const id of row) {
      const k = KEY_BY_ID[id];
      if (!k) continue;
      const btn = document.createElement('button');
      btn.className = 'key' + (k.mod ? ' mod' : '');
      btn.dataset.key = id;
      btn.style.flexGrow = String(k.wide || 1);

      const main = document.createElement('span');
      main.className = 'main';
      main.textContent = k.main;
      btn.appendChild(main);
      if (k.sym) {
        const sym = document.createElement('span');
        sym.className = 'sym';
        sym.textContent = k.sym;
        btn.appendChild(sym);
      }

      // A tap is a press the ROM has to be given time to read: a key that is
      // let go of at once falls between two of the ROM's scans and the machine
      // never sees it, so it stays down for the frames a typed key is held for.
      const pressKey = () => {
        kb.press(id);
        syncKeyVisuals();
      };
      const letGoKey = () => {
        afterFrames(KEY_HOLD_FRAMES, () => {
          kb.release(id);
          syncKeyVisuals();
        });
        syncKeyVisuals();
      };

      let pointerId = null;
      // When the pointer of this key went, which is when the click that follows
      // it has already been dealt with — a browser that reports no pointer at
      // all presses the key from that click instead, which is what a mouse does.
      let lifted = 0;
      btn.addEventListener('pointerdown', (e) => {
        e.preventDefault();
        ensureAudio();
        if (pointerId !== null) return;
        pointerId = e.pointerId;
        const held = e.pointerId;
        try { btn.setPointerCapture(held); } catch (err) { /* ignore */ }
        // A finger lifted anywhere lets this key go: a release the button never
        // sees would leave the key held down on the Spectrum for good.
        holdPointer(held, () => {
          if (pointerId !== held) return;
          pointerId = null;
          lifted = performance.now();
          letGoKey();
        });
        pressKey();
      });

      btn.addEventListener('click', () => {
        // The click of a tap whose pointer has already pressed the key is that
        // press and no other: only a click that came with no pointer is taken.
        if (performance.now() - lifted < 1000) return;
        ensureAudio();
        pressKey();
        letGoKey();
      });
      rowEl.appendChild(btn);
    }
    grid.appendChild(rowEl);
  }
}

function syncKeyVisuals() {
  for (const btn of document.querySelectorAll('.key')) {
    const id = btn.dataset.key;
    btn.classList.toggle('on', kb.locked.has(id) || kb.sticky.has(id)
      || kb.down.has(id) || kb.extra.has(id));
  }
  syncShiftLock();
}

// The SHIFT LOCK chip says what it will do: while the lock is on, CAPS SHIFT is
// held down and every key is the shifted one, and a tap on it lets it go again.
// The lit chip is the shorter word of the two, so the row of chips still fits a
// phone while the lock is on.
function syncShiftLock() {
  const btn = document.querySelector('[data-kb="shift"]');
  if (!btn) return;
  const on = kb.locked.has('caps');
  btn.classList.toggle('active', on);
  btn.textContent = on ? 'UNLOCK' : 'SHIFT LOCK';
}

// A key of the phone's own keyboard is not held as long as a finger on the
// screen: a quick press is down and up between two of the ROM's keyboard scans,
// and the machine never sees it at all. The machine frame each one was pressed
// on is kept, so a press let go of too soon is let go of once it has been down
// long enough to be read, and one held past that by its own release.
const physicalSince = new Map();

function pressPhysical(code) {
  const id = physicalKey(code);
  if (!id) return false;
  // The phone's own keyboard repeats a key that is held: it is already down.
  if (physicalSince.has(id)) return true;
  physicalSince.set(id, machine.frameCount + KEY_HOLD_FRAMES);
  kb.physicalDown(code);
  syncKeyVisuals();
  return true;
}

function releasePhysical(code) {
  const id = physicalKey(code);
  if (!id) return false;
  const until = physicalSince.get(id);
  if (until === undefined) return kb.physicalUp(code);
  physicalSince.delete(id);
  const left = until - machine.frameCount;
  if (left <= 0) {
    kb.physicalUp(code);
    syncKeyVisuals();
    return true;
  }
  afterFrames(left, () => {
    // Pressed again while it was being waited out: its own release lets it go.
    if (physicalSince.has(id)) return;
    kb.physicalUp(code);
    syncKeyVisuals();
  });
  return true;
}

// A phone key has room for one legend and no more, so the keyword a 48 BASIC
// letter key stands for — CLEAR on X, PRINT on P — cannot be printed on the key
// as it is on the machine. The line under the keys says how the ROM that is
// running takes them instead: a 48 makes a letter its keyword, and a 128 has no
// keyword keys at all.
function syncKbHint() {
  const hint = $('kb-hint');
  if (!hint) return;
  const kind = runningRomKind();
  if (kind === '48') {
    hint.textContent = '48 BASIC: a letter key is the keyword itself — X is CLEAR, P is PRINT, '
      + 'J is LOAD — with no shift of its own. SYMBOL SHIFT gives the symbol under the key.';
  } else if (kind === '128') {
    hint.textContent = '128 BASIC has no keyword keys: a word is typed letter by letter, CLEAR '
      + 'as C L E A R. SYMBOL SHIFT gives the symbol under the key.';
  } else if (kind === 'custom') {
    hint.textContent = 'This ROM takes the keys its own way: a letter may be its keyword, as in '
      + '48 BASIC, or the letter itself.';
  } else if (machine.is128) {
    hint.textContent = 'The 128 takes its editor ROM and its menu for the cursor keys and '
      + 'ENTER: import the 128K ROM in MENU → Boot ROMs, or nothing is drawn at all.';
  } else {
    hint.textContent = 'No ROM is imported, so no key is read — import a 48K or 128K ROM '
      + 'in MENU → Boot ROMs to type.';
  }
}

function showKeyboard(show) {
  const bar = $('keyboard');
  bar.classList.toggle('hidden', !show);
  // The line under the keys is set before the panel is measured, so that held
  // sideways the app ends above all of it and not over the last line.
  syncKbHint();
  $('btn-kb').classList.toggle('active', show);
  $('app').classList.toggle('kb-open', show);
  document.body.classList.toggle('kb-open', show);
  // Held upright the keys are part of the column, under the picture, so the app
  // makes no room for them. Held sideways they are a panel over its bottom, and
  // the app ends above them instead of the keys covering the picture.
  const overlaid = show && getComputedStyle(bar).position === 'fixed';
  $('app').style.bottom = overlaid ? (bar.offsetHeight + 8) + 'px' : '';
  fitScreen();
  syncKeyVisuals();
}

// -------------------------------------------------------------------- joystick
const joy = { dx: 0, dy: 0, fire: false };
// The on-screen stick and a controller each keep what they are holding: the
// controller wins a direction it is pushing, and either of them can fire.
const touchJoy = { dx: 0, dy: 0, fire: false };
const padJoy = { dx: 0, dy: 0, fire: false };

// A finger can come up anywhere — off the stick, off FIRE, over the picture — and
// iOS does not always hand that release to the control the drag started on, since
// a pointer capture can be refused. A control left holding a pointer that is gone
// keeps pushing its direction or its button down for the rest of the session, so
// every release is caught at the window instead.
const heldPointers = new Map();

function holdPointer(pointerId, release) {
  heldPointers.set(pointerId, release);
}

function releasePointer(e) {
  activePointers.delete(e.pointerId);
  const release = heldPointers.get(e.pointerId);
  if (!release) return;
  heldPointers.delete(e.pointerId);
  release();
}

// Every pointer the browser says is down. A control whose release never arrives —
// iOS refuses a capture, the app goes away mid-drag, a system gesture takes over —
// is let go of by the frame that finds its pointer gone, so the stick cannot be
// left pushing right, and CAPS SHIFT with it, for the rest of the session.
const activePointers = new Set();

function sweepPointers() {
  if (!activePointers.size && !heldPointers.size) return;
  for (const id of Array.from(heldPointers.keys())) {
    if (activePointers.has(id)) continue;
    const release = heldPointers.get(id);
    heldPointers.delete(id);
    release();
  }
}

// Everything the controls are holding down, let go of at once: the machine is
// being replaced or put away, and a direction or a key left down is not part of
// what comes next.
function releaseControls() {
  activePointers.clear();
  for (const release of Array.from(heldPointers.values())) release();
  heldPointers.clear();
  touchJoy.dx = 0;
  touchJoy.dy = 0;
  touchJoy.fire = false;
  padJoy.dx = 0;
  padJoy.dy = 0;
  padJoy.fire = false;
  joy.dx = 0;
  joy.dy = 0;
  joy.fire = false;
  const stick = $('stick');
  if (stick) stick.style.transform = 'translate(0,0)';
  applyJoystick();
}

// The joystick the machine reads: the controller's direction when it is pushing
// one, else the on-screen stick's, and either one's fire button.
function updateJoy() {
  joy.dx = padJoy.dx || touchJoy.dx;
  joy.dy = padJoy.dy || touchJoy.dy;
  joy.fire = padJoy.fire || touchJoy.fire;
  applyJoystick();
}

function applyJoystick() {
  const dz = settings.pad === 'dpad' ? 0.5 : 0.38;
  const up = joy.dy < -dz;
  const down = joy.dy > dz;
  const left = joy.dx < -dz;
  const right = joy.dx > dz;

  let kemp = 0;
  if (right) kemp |= 1;
  if (left) kemp |= 2;
  if (down) kemp |= 4;
  if (up) kemp |= 8;
  if (joy.fire) kemp |= 16;
  machine.kempston = kemp;

  const dirKeys = ['5', '6', '7', '8', '0', 'caps', 'q', 'a', 'o', 'p', 'space'];
  for (const id of dirKeys) kb.extra.delete(id);
  const mode = settings.joystick;
  if (mode === 'sinclair') {
    if (left) kb.extra.add('5');
    if (down) kb.extra.add('6');
    if (up) kb.extra.add('7');
    if (right) kb.extra.add('8');
    if (joy.fire) kb.extra.add('0');
  } else if (mode === 'qaop') {
    if (left) kb.extra.add('o');
    if (down) kb.extra.add('a');
    if (up) kb.extra.add('q');
    if (right) kb.extra.add('p');
    if (joy.fire) kb.extra.add('space');
  } else if (mode === 'cursor') {
    if (left) { kb.extra.add('caps'); kb.extra.add('5'); }
    if (down) { kb.extra.add('caps'); kb.extra.add('6'); }
    if (up) { kb.extra.add('caps'); kb.extra.add('7'); }
    if (right) { kb.extra.add('caps'); kb.extra.add('8'); }
    if (joy.fire) kb.extra.add('0');
  } else {
    // Kempston is not every game's idea of a joystick. The stick holds, alongside
    // port 0x1F, every key the common keyboard layouts use for the same thing: the
    // Spectrum's own cursor keys — CAPS SHIFT with 5, 6, 7 and 8 — and the QAOP
    // keys with SPACE for fire, which is what most 48K games and a game maker's
    // own editor read. A game that ignores the stick is then one that is reading a
    // port the emulator does not answer, not one whose keys are never pressed.
    if (left) { kb.extra.add('caps'); kb.extra.add('5'); kb.extra.add('o'); }
    if (down) { kb.extra.add('caps'); kb.extra.add('6'); kb.extra.add('a'); }
    if (up) { kb.extra.add('caps'); kb.extra.add('7'); kb.extra.add('q'); }
    if (right) { kb.extra.add('caps'); kb.extra.add('8'); kb.extra.add('p'); }
    if (joy.fire) { kb.extra.add('0'); kb.extra.add('space'); }
  }
  kb.matrixRow();
  syncKeyVisuals();
  syncPadArrows();
  const fireBtn = $('btn-fire');
  if (fireBtn) fireBtn.classList.toggle('on', joy.fire);
}

// The cross lights the directions it is holding, so a thumb can see what it
// pressed without a moving stick under it.
function syncPadArrows() {
  const dz = 0.5;
  for (const el of document.querySelectorAll('.dpad-dir')) {
    const dir = el.dataset.dir;
    const on = (dir === 'up' && joy.dy < -dz)
      || (dir === 'down' && joy.dy > dz)
      || (dir === 'left' && joy.dx < -dz)
      || (dir === 'right' && joy.dx > dz);
    el.classList.toggle('on', on);
  }
}

// A stick for fine control, or a cross for four fixed directions: the picture of
// the control follows the setting, and both feed the same joystick.
function showPadShape() {
  $('app').classList.toggle('dpad', settings.pad === 'dpad');
  for (const btn of document.querySelectorAll('#seg-pad button')) {
    btn.classList.toggle('active', btn.dataset.pad === settings.pad);
  }
  syncPadArrows();
}

function setupJoystick() {
  const pad = $('joystick');
  const stick = $('stick');
  let pointerId = null;

  const move = (e) => {
    const r = pad.getBoundingClientRect();
    const cx = r.left + r.width / 2;
    const cy = r.top + r.height / 2;
    let dx = (e.clientX - cx) / (r.width * 0.34);
    let dy = (e.clientY - cy) / (r.height * 0.34);
    const m = Math.hypot(dx, dy);
    if (m > 1) { dx /= m; dy /= m; }
    if (settings.pad === 'dpad') {
      // A cross has four directions and nothing in between: the middle is a
      // dead zone, and a corner gives the two directions it lies between.
      const step = 0.5;
      touchJoy.dx = dx < -step ? -1 : dx > step ? 1 : 0;
      touchJoy.dy = dy < -step ? -1 : dy > step ? 1 : 0;
      updateJoy();
      return;
    }
    touchJoy.dx = dx;
    touchJoy.dy = dy;
    stick.style.transform = 'translate(' + (dx * r.width * 0.28).toFixed(1) + 'px,' + (dy * r.height * 0.28).toFixed(1) + 'px)';
    updateJoy();
  };

  const end = () => {
    touchJoy.dx = 0;
    touchJoy.dy = 0;
    stick.style.transform = 'translate(0,0)';
    updateJoy();
  };

  pad.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ensureAudio();
    // The newest finger owns the stick: an older one that was never released
    // must not leave the stick dead.
    pointerId = e.pointerId;
    const id = e.pointerId;
    holdPointer(id, () => {
      if (pointerId !== id) return;
      pointerId = null;
      end();
    });
    try { pad.setPointerCapture(id); } catch (err) { /* ignore */ }
    move(e);
  });
  pad.addEventListener('pointermove', (e) => {
    if (pointerId !== e.pointerId) return;
    e.preventDefault();
    move(e);
  });

  const fire = $('btn-fire');
  let firePointer = null;
  fire.addEventListener('pointerdown', (e) => {
    e.preventDefault();
    ensureAudio();
    firePointer = e.pointerId;
    const id = e.pointerId;
    holdPointer(id, () => {
      if (firePointer !== id) return;
      firePointer = null;
      touchJoy.fire = false;
      updateJoy();
    });
    try { fire.setPointerCapture(id); } catch (err) { /* ignore */ }
    touchJoy.fire = true;
    updateJoy();
  });
}

// ------------------------------------------------------------------- gamepad
// A wired or Bluetooth Xbox controller — and any other controller the browser
// reports as a standard gamepad — drives the same joystick as the on-screen
// stick: the left stick or D-pad moves, and the face buttons and either trigger
// fire. A controller's state is handed out only when it is asked for, so the
// pad is read with the machine's clock in pollGamepad() rather than from
// events: an untouched controller is left alone, and one taken away lets go of
// what it was holding.
const GAMEPAD_DEADZONE = 0.28;
const GAMEPAD_FIRE_BUTTONS = [0, 1, 2, 3, 6, 7]; // A, B, X, Y, LT, RT
const GAMEPAD_HINT = 'Wired or Bluetooth Xbox controller: left stick or D-pad moves, '
  + 'A (or any face button or trigger) fires.';
let gamepadHintLabel = null;
let gamepadHoldOff = false;

function gamepadButton(pad, index) {
  const b = pad.buttons && pad.buttons[index];
  if (!b) return false;
  return !!b.pressed || (b.value || 0) > 0.5;
}

function connectedGamepad() {
  if (typeof navigator.getGamepads !== 'function') return null;
  let pads;
  try { pads = navigator.getGamepads(); } catch (err) { return null; }
  if (!pads) return null;
  let other = null;
  for (let i = 0; i < pads.length; i++) {
    const pad = pads[i];
    if (!pad || pad.connected === false) continue;
    if (pad.mapping === 'standard' || /xbox/i.test(pad.id || '')) return pad;
    if (!other) other = pad;
  }
  return other;
}

function updateGamepadHint(pad) {
  const hint = $('gamepad-hint');
  if (!hint) return;
  const id = pad ? (pad.id || 'Controller') : '';
  if (id === gamepadHintLabel) return;
  gamepadHintLabel = id;
  if (!pad) {
    hint.textContent = GAMEPAD_HINT;
    return;
  }
  const label = (pad.id || 'Controller').replace(/\s*\(.*$/, '').trim() || 'Controller';
  hint.textContent = label + ' connected — left stick or D-pad moves, '
    + 'A (or any face button or trigger) fires.';
}

function setPadJoy(dx, dy, fire) {
  if (padJoy.dx === dx && padJoy.dy === dy && padJoy.fire === fire) return;
  padJoy.dx = dx;
  padJoy.dy = dy;
  padJoy.fire = fire;
  updateJoy();
  if (dx || dy || fire) ensureAudio();
}

function pollGamepad() {
  const pad = connectedGamepad();
  updateGamepadHint(pad);
  if (!pad) {
    gamepadHoldOff = false;
    setPadJoy(0, 0, 0);
    return;
  }

  let anyButton = false;
  const buttonCount = pad.buttons ? pad.buttons.length : 0;
  for (let i = 0; i < buttonCount; i++) {
    const b = pad.buttons[i];
    if (b && (b.pressed || (b.value || 0) > 0.5)) { anyButton = true; break; }
  }

  // The splash is cleared by a controller button as it is by a key: the press
  // that clears it is not given to the machine, which waits for the buttons to
  // come up before the controller drives the game.
  const splash = $('splash');
  if (splash && !splash.classList.contains('gone')) {
    if (anyButton) {
      gamepadHoldOff = true;
      window.dispatchEvent(new Event('gamepadbuttondown'));
    }
    setPadJoy(0, 0, 0);
    return;
  }
  if (gamepadHoldOff) {
    if (anyButton) {
      setPadJoy(0, 0, 0);
      return;
    }
    gamepadHoldOff = false;
  }

  let dx = 0;
  let dy = 0;
  const axes = pad.axes || [];
  const ax = Number(axes[0]) || 0;
  const ay = Number(axes[1]) || 0;
  const mag = Math.hypot(ax, ay);
  if (mag > GAMEPAD_DEADZONE) {
    const nx = ax / mag;
    const ny = ay / mag;
    if (nx > 0.38) dx = 1;
    else if (nx < -0.38) dx = -1;
    if (ny > 0.38) dy = 1;
    else if (ny < -0.38) dy = -1;
  }
  // The D-pad is buttons 12-15 in the standard mapping, and takes over the
  // axis it is pressed on: a stick resting off-centre never fights it.
  if (gamepadButton(pad, 12)) dy = -1;
  if (gamepadButton(pad, 13)) dy = 1;
  if (gamepadButton(pad, 14)) dx = -1;
  if (gamepadButton(pad, 15)) dx = 1;

  let fire = false;
  for (const index of GAMEPAD_FIRE_BUTTONS) {
    if (gamepadButton(pad, index)) { fire = true; break; }
  }
  setPadJoy(dx, dy, fire);
}

// ---------------------------------------------------------------------- drawer
function openDrawer() {
  drawerOpen = true;
  // The menu is used with the same thumb that was on the stick: a direction left
  // held while it is open is a player running off on his own when it closes.
  releaseControls();
  $('drawer').classList.remove('hidden');
  $('drawer-backdrop').classList.remove('hidden');
  refreshStateList();
  refreshGameList();
  updateRomUI();
  updateModelUI();
  updateTapeUI();
  // The speed is written from the last second the machine ran, so it is there as
  // soon as the menu is open rather than a second later.
  writeSpeedLine();
}

function closeDrawer() {
  drawerOpen = false;
  $('drawer').classList.add('hidden');
  $('drawer-backdrop').classList.add('hidden');
}

function toast(message) {
  const el = $('toast');
  el.textContent = message;
  el.classList.remove('hidden');
  clearTimeout(toast.timer);
  toast.timer = setTimeout(() => el.classList.add('hidden'), 2600);
}

// ------------------------------------------------------------ debug report
// The live line over the picture: the same numbers the report prints, read
// while a game stutters or a tune stops rather than copied out after it. It is
// off until the menu's switch is on, since its corner is over the picture the
// game is drawn in.
function updateHud() {
  const el = $('hud');
  if (!el) return;
  if (!settings.hud) {
    if (!el.classList.contains('hidden')) el.classList.add('hidden');
    return;
  }
  const text = buildHud({ debug, audio, paused });
  if (el.textContent !== text) el.textContent = text;
  if (el.classList.contains('hidden')) el.classList.remove('hidden');
}

function makeReport() {
  return buildReport({
    debug,
    machine,
    audio,
    settings,
    roms: { rom48: !!rom48, rom128: !!rom128 },
    samples: made,
    paused,
    hidden: document.visibilityState === 'hidden'
  });
}

function showReport(text) {
  const box = $('debug-report');
  box.textContent = text;
  box.classList.remove('hidden');
  box.scrollTop = 0;
}

// The report has to leave the phone to be read: the clipboard takes it, and
// where the browser refuses that, the text is left selected in the box so a long
// press copies it by hand.
async function copyReport(text) {
  try {
    await navigator.clipboard.writeText(text);
    toast('Report copied — paste it where it can be read');
    return;
  } catch (err) {
    // No clipboard here, or iOS wants a tap of its own: the box is selected.
  }
  try {
    const range = document.createRange();
    range.selectNodeContents($('debug-report'));
    const sel = window.getSelection();
    sel.removeAllRanges();
    sel.addRange(range);
    toast('Report selected — long press it to copy');
  } catch (err) {
    toast('Could not copy the report');
  }
}

// ------------------------------------------------------------------- wake lock
let wakeLock = null;
async function requestWakeLock() {
  if (!settings.wake) return;
  if (!('wakeLock' in navigator)) return;
  try {
    wakeLock = await navigator.wakeLock.request('screen');
  } catch (err) {
    wakeLock = null;
  }
}

// --------------------------------------------------------------- input setup
function fileInput(id, handler) {
  const input = $(id);
  input.addEventListener('change', () => {
    const file = input.files && input.files[0];
    if (file) handler(file);
    input.value = '';
  });
}

// A folder pick or a multi-file pick hands over a list: the input is only
// emptied once every file has been read out of it.
function filesInput(id, handler) {
  const input = $(id);
  input.addEventListener('change', async () => {
    const files = Array.from(input.files || []);
    if (files.length) await handler(files);
    input.value = '';
  });
}

// A text field in the menu — the library's search box — takes the phone's
// keyboard itself, so its keys, selection and paste stay with the field.
function isTypingTarget(target) {
  const node = target && target.nodeType === 3 ? target.parentNode : target;
  if (!node || !node.tagName) return false;
  const tag = node.tagName.toLowerCase();
  if (tag === 'input' || tag === 'textarea' || tag === 'select') return true;
  // The debug report is read and copied like a text field: what it says is text
  // to be taken off the phone, not a key to the Spectrum.
  if (node.closest && node.closest('.report')) return true;
  return node.isContentEditable === true;
}

function bindUI() {
  // Each pick can bring a 128's two ROMs at once, so both slots are filled by
  // one import; a single file goes in the slot its own words, or its name, say it
  // is, and one that says nothing goes in the slot that was tapped.
  filesInput('file-rom48', (files) => importROMs(files, 'rom48'));
  filesInput('file-rom128', (files) => importROMs(files, 'rom128'));
  fileInput('file-game', (f) => loadGame(f));
  filesInput('file-games', (files) => importGames(files));
  filesInput('file-games-folder', (files) => importGames(files));

  document.addEventListener('click', (e) => {
    const target = e.target.closest ? e.target.closest('[data-import]') : null;
    if (!target) return;
    const which = target.dataset.import;
    if (which === 'rom48') $('file-rom48').click();
    else if (which === 'rom128') $('file-rom128').click();
  });

  $('btn-zoom-in').addEventListener('click', () => stepZoom(true));
  $('btn-zoom-out').addEventListener('click', () => stepZoom(false));

  // The picture itself is dragged once it is larger than the stage: that is what
  // following the action means when it is zoomed in.
  const stage = $('stage');
  stage.addEventListener('pointerdown', (e) => {
    if (!(zoomLevel > 1)) return;
    if (e.target.closest && e.target.closest('.zoom-btn')) return;
    panPointer = e.pointerId;
    panFrom = { x: e.clientX, y: e.clientY, panX: pan.x, panY: pan.y };
    try { stage.setPointerCapture(e.pointerId); } catch (err) { /* ignore */ }
    e.preventDefault();
  });
  stage.addEventListener('pointermove', (e) => {
    if (panPointer !== e.pointerId || !panFrom) return;
    e.preventDefault();
    pan.x = panFrom.panX + (e.clientX - panFrom.x);
    pan.y = panFrom.panY + (e.clientY - panFrom.y);
    clampPan();
    applyPan();
  });
  const panEnd = (e) => {
    if (panPointer !== e.pointerId) return;
    panPointer = null;
    panFrom = null;
  };
  stage.addEventListener('pointerup', panEnd);
  stage.addEventListener('pointercancel', panEnd);

  $('btn-menu').addEventListener('click', openDrawer);
  $('drawer-close').addEventListener('click', closeDrawer);
  $('drawer-backdrop').addEventListener('click', closeDrawer);
  $('btn-unload-roms').addEventListener('click', () => {
    unloadROMs();
    closeDrawer();
  });

  for (const btn of document.querySelectorAll('#seg-model button')) {
    btn.addEventListener('click', () => {
      const model = Number(btn.dataset.model);
      settings.model = model;
      store.kvSet('settings', settings).catch(() => {});
      bootMachine();
      closeDrawer();
    });
  }

  $('btn-model').addEventListener('click', () => {
    const next = machine.is128 ? 48 : 128;
    settings.model = next;
    store.kvSet('settings', settings).catch(() => {});
    bootMachine();
  });

  $('btn-load-tape').addEventListener('click', () => $('file-game').click());

  $('btn-import-games').addEventListener('click', () => $('file-games').click());
  $('btn-import-folder').addEventListener('click', () => $('file-games-folder').click());
  $('btn-import-shipped').addEventListener('click', importShippedGames);
  $('btn-clear-games').addEventListener('click', clearLibrary);
  // The list is rebuilt for the search, and a letter typed at speed must not
  // rebuild it on every keystroke.
  let searchTimer = 0;
  $('game-search').addEventListener('input', () => {
    clearTimeout(searchTimer);
    searchTimer = setTimeout(renderGameList, 120);
  });

  $('btn-tape-play').addEventListener('click', () => {
    if (!machine.tape.inserted) { toast('Insert a tape first'); return; }
    ensureAudio();
    machine.tape.play(machine.z80.ts);
    updateTapeUI();
  });
  $('btn-tape-stop').addEventListener('click', () => {
    machine.tape.stop();
    updateTapeUI();
  });
  $('btn-tape-rewind').addEventListener('click', () => {
    machine.tape.rewind();
    updateTapeUI();
  });
  $('btn-tape-eject').addEventListener('click', () => {
    machine.tape.reset();
    store.kvDel('tape').catch(() => {});
    currentGame = '';
    updateTapeUI();
  });

  $('btn-autoload').addEventListener('click', () => {
    if (!machine.tape.inserted) { toast('Insert a tape first'); return; }
    closeDrawer();
    // Start from a booted machine and type at its prompt: a game that is running
    // owns the keyboard, and a machine that is still booting swallows the keys.
    autoLoadTape();
  });

  $('btn-reset').addEventListener('click', () => {
    closeDrawer();
    // A tape that is in the machine is loaded again after the reset, the way it
    // was started when it was inserted; a reset with no tape is a plain reset.
    if (machine.tape.inserted && basicReady()) { autoLoadTape(); return; }
    machine.reset();
    audio.flush();
    present();
  });

  $('btn-save').addEventListener('click', saveState);
  $('btn-make-state').addEventListener('click', saveState);

  // The report is taken while the game runs, so what it says is what the game
  // was doing at the moment it read as stuttering or as silent.
  $('btn-debug').addEventListener('click', () => {
    showReport(makeReport());
    toast('Report made — COPY REPORT takes it off the phone');
  });
  $('btn-copy-report').addEventListener('click', () => {
    const text = makeReport();
    showReport(text);
    copyReport(text);
  });
  // The checks build machines of their own, so they are brought in on the tap:
  // the emulator is not slowed at its start for a test nobody asked for, and the
  // same checks the page runs are what the menu lists.
  $('btn-self-test').addEventListener('click', async () => {
    showReport('Running the self test…');
    try {
      const { selfTestReport } = await import('./selftest.js');
      showReport(selfTestReport());
      toast('Self test finished');
    } catch (err) {
      showReport('The self test did not run: ' + (err && err.message ? err.message : err));
    }
  });

  $('btn-pause').addEventListener('click', () => {
    pausedByHide = false;
    setPaused(!paused);
  });

  $('btn-kb').addEventListener('click', () => {
    showKeyboard($('keyboard').classList.contains('hidden'));
  });

  for (const btn of document.querySelectorAll('[data-kb]')) {
    btn.addEventListener('click', () => {
      const act = btn.dataset.kb;
      if (act === 'hide') { showKeyboard(false); return; }
      if (act === 'load') {
        if (!machine.tape.inserted) { toast('Insert a tape first'); return; }
        showKeyboard(false);
        typeLoad();
        return;
      }
      if (act === 'play') {
        if (!machine.tape.inserted) { toast('Insert a tape first'); return; }
        ensureAudio();
        machine.tape.play(machine.z80.ts);
        updateTapeUI();
        return;
      }
      if (act === 'rewind') {
        machine.tape.rewind();
        updateTapeUI();
        return;
      }
      if (act === 'shift') {
        // SHIFT LOCK holds CAPS SHIFT down until it is tapped again: every key
        // in between is the shifted one, which a phone with no shift key needs.
        kb.toggleLock('caps');
        syncKeyVisuals();
        return;
      }
    });
  }

  $('volume').addEventListener('input', () => {
    settings.volume = Number($('volume').value) / 100;
    audio.setVolume(settings.volume);
    store.kvSet('settings', settings).catch(() => {});
  });

  $('scanlines-toggle').addEventListener('change', () => {
    settings.scanlines = $('scanlines-toggle').checked;
    store.kvSet('settings', settings).catch(() => {});
    machine.invalidate();
    present();
  });

  $('crop-toggle').addEventListener('change', () => {
    settings.crop = $('crop-toggle').checked;
    store.kvSet('settings', settings).catch(() => {});
    setupCanvas();
    fitScreen();
    present();
  });

  $('wake-toggle').addEventListener('change', () => {
    settings.wake = $('wake-toggle').checked;
    store.kvSet('settings', settings).catch(() => {});
    if (settings.wake) requestWakeLock();
  });

  $('hud-toggle').addEventListener('change', () => {
    settings.hud = $('hud-toggle').checked;
    store.kvSet('settings', settings).catch(() => {});
    lastHudAt = 0;
    updateHud();
  });

  const padSeg = document.querySelectorAll('[data-pad]');
  for (const btn of padSeg) {
    btn.addEventListener('click', () => {
      settings.pad = btn.dataset.pad;
      store.kvSet('settings', settings).catch(() => {});
      showPadShape();
    });
  }

  const joySeg = document.querySelectorAll('[data-joystick]');
  for (const btn of joySeg) {
    btn.addEventListener('click', () => {
      settings.joystick = btn.dataset.joystick;
      for (const b of joySeg) b.classList.toggle('active', b === btn);
      store.kvSet('settings', settings).catch(() => {});
      applyJoystick();
    });
  }

  window.addEventListener('keydown', (e) => {
    // The library's search box takes the phone's keyboard itself, so a letter
    // typed there is a letter and not a Spectrum key.
    if (isTypingTarget(e.target)) return;
    if (pressPhysical(e.code)) e.preventDefault();
  });
  window.addEventListener('keyup', (e) => {
    if (isTypingTarget(e.target)) return;
    if (releasePhysical(e.code)) e.preventDefault();
  });
  // A key held when the phone takes the page away never sends its release, and
  // the machine would read it as held down for the rest of the session: every
  // key is let go of here, as a finger on the stick is.
  window.addEventListener('blur', () => {
    physicalSince.clear();
    kb.clear();
    syncKeyVisuals();
  });

  window.addEventListener('resize', () => { fitScreen(); });
  window.addEventListener('orientationchange', () => {
    setTimeout(fitScreen, 250);
  });

  document.addEventListener('visibilitychange', () => {
    if (document.visibilityState === 'hidden') {
      // The machine stops where it is, and so does the tape: nothing runs while
      // the page is away. The tape is left inserted and playing, since stopping
      // it would end a load that is in progress.
      if (!paused) {
        pausedByHide = true;
        setPaused(true);
      }
      // A finger on the stick when the app goes away never reports its release,
      // and the control it was holding would still be held when the page returns.
      releaseControls();
    } else if (pausedByHide) {
      // Coming back is what starts it again: a machine left waiting for a
      // RESUME tap reads as one that has frozen after a while away.
      pausedByHide = false;
      setPaused(false);
    }
  });

  document.addEventListener('pointerdown', () => { ensureAudio(); }, { passive: true });

  // A release is caught wherever the finger is when it happens, so no control is
  // left holding a pointer the browser has already let go of.
  window.addEventListener('pointerdown', (e) => { activePointers.add(e.pointerId); }, true);
  for (const type of ['pointerup', 'pointercancel', 'lostpointercapture']) {
    window.addEventListener(type, releasePointer, true);
  }

  // Text in the library's search box can be selected and pasted like in any
  // other field: only the emulator's own surface swallows these.
  const block = (e) => {
    if (isTypingTarget(e.target)) return;
    e.preventDefault();
  };

  for (const type of ['contextmenu', 'selectstart', 'dragstart', 'copy', 'cut', 'paste', 'gesturestart', 'gesturechange', 'gestureend', 'dblclick']) {
    document.addEventListener(type, block, { passive: false });
  }
  let lastTouchEnd = 0;
  document.addEventListener('touchend', (e) => {
    const now = Date.now();
    if (now - lastTouchEnd < 320) e.preventDefault();
    lastTouchEnd = now;
  }, { passive: false });
}

// ------------------------------------------------------------------- splash
// The app opens on the splash, which has the maker's name and the permission
// the boot ROMs are distributed under. It stays until a key or a tap, so the
// words are read at any pace, and it then fades out and is taken out of the
// page.
//
// The press that clears it is not given to the machine behind it: a key typed at
// the splash would otherwise land in the ROM the moment the app is open.
function showSplash() {
  const splash = $('splash');
  if (!splash) return;
  let gone = false;
  const dismiss = (e) => {
    if (gone) return;
    gone = true;
    if (e && e.type === 'keydown') {
      e.preventDefault();
      e.stopPropagation();
    }
    window.removeEventListener('keydown', dismiss, true);
    window.removeEventListener('pointerdown', dismiss, true);
    window.removeEventListener('gamepadbuttondown', dismiss, true);
    splash.classList.add('gone');
    setTimeout(() => splash.remove(), 500);
  };
  window.addEventListener('keydown', dismiss, true);
  window.addEventListener('pointerdown', dismiss, true);
  window.addEventListener('gamepadbuttondown', dismiss, true);
}

// ----------------------------------------------------------------------- init
async function init() {
  setupCanvas();
  buildKeyboard();
  setupJoystick();
  bindUI();
  fitScreen();

  try {
    await store.openDB();
    const saved = await store.kvGet('settings');
    if (saved) Object.assign(settings, saved);
    rom48 = (await store.kvGet('rom48')) || null;
    rom128 = (await store.kvGet('rom128')) || null;
    // A set imported before the slots were named for their chips can have gone in
    // the wrong way round, and each image is moved to the slot its own words say
    // it is rather than thrown away — ROM 0 is the 128's editor and menu, ROM 1
    // is 48 BASIC. An image that says nothing about itself is left where it is.
    if (rom48 && romKind(rom48) === '128') {
      const editor = rom48;
      rom48 = romKind(rom128) === '48' ? rom128 : null;
      rom128 = editor;
      await store.kvSet('rom48', rom48);
      await store.kvSet('rom128', rom128);
    }
    if (rom128 && romKind(rom128) === '48') {
      const basic = rom128;
      rom128 = romKind(rom48) === '128' ? rom48 : null;
      rom48 = basic;
      await store.kvSet('rom48', rom48);
      await store.kvSet('rom128', rom128);
    }
    const tape = await store.kvGet('tape');
    if (tape && tape.bytes) {
      try {
        if (/\.tzx$/i.test(tape.name)) machine.tape.loadTZX(new Uint8Array(tape.bytes), tape.name);
        else machine.tape.loadTAP(new Uint8Array(tape.bytes), tape.name);
        currentGame = String(tape.name).replace(/\.[^.]+$/, '');
      } catch (err) { machine.tape.reset(); }
    }
  } catch (err) {
    // IndexedDB is unavailable: the emulator still works for this session.
  }

  $('volume').value = String(Math.round(settings.volume * 100));
  $('scanlines-toggle').checked = !!settings.scanlines;
  $('crop-toggle').checked = !!settings.crop;
  $('wake-toggle').checked = !!settings.wake;
  $('hud-toggle').checked = !!settings.hud;
  audio.setVolume(settings.volume);
  updateHud();
  setupCanvas();
  fitScreen();
  for (const btn of document.querySelectorAll('[data-joystick]')) {
    btn.classList.toggle('active', btn.dataset.joystick === settings.joystick);
  }
  showPadShape();

  updateRomUI();
  updateTapeUI();

  // The machine is brought up on the ROMs kept on this device, or blank when
  // none is: nothing of the emulator's own stands in for one.
  bootMachine();
  // A copy of the game an older export left in the library, or the tape the
  // machine is holding, is built again by the engine the game is made with now.
  refreshShippedGames().catch(() => { /* the library stays as it was */ });

  rafId = requestAnimationFrame(loop);
  // The timer is only a stand-in for animation frames that iOS stops sending,
  // and it asks twice a frame: a timer slower than that would let a frame fall
  // due and wait to be run, and the machine would owe the card the difference
  // at every tick. Half a frame is what the queue is kept ahead by and more,
  // so a frame run within half a frame of falling due is a queue never short.
  setInterval(watchFrame, FRAME_MS / 2);
}

showSplash();
init();
