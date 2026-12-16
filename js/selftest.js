// Self tests for the Z80 core, the tape timeline, the AY chip and the machine.
// Open selftest.html; the page reports PASS/FAIL for every check.

import { Z80 } from './z80.js';
import { Tape } from './tape.js';
import { AY } from './ay.js';
import { Machine, romKind } from './machine.js';
import { AudioOutput } from './audio.js';
import { loadSequence } from './keys.js';
import { loadSNA, loadZ80 } from './snapshot.js';
import { DebugLog, buildReport, buildHud } from './debug.js';

const results = [];

function check(name, fn) {
  try {
    fn();
    results.push({ name, pass: true });
  } catch (err) {
    results.push({ name, pass: false, detail: err && err.message ? err.message : String(err) });
  }
}

function eq(actual, expected, what) {
  if (actual !== expected) {
    throw new Error((what || 'value') + ': expected ' + expected + ', got ' + actual);
  }
}

// --- z80 harness --------------------------------------------------------
function makeCPU() {
  const mem = new Uint8Array(65536);
  const ports = new Map();
  const writes = [];
  const bus = {
    read: (a) => mem[a & 0xffff],
    write: (a, v) => { mem[a & 0xffff] = v & 0xff; },
    readPort: (p) => (ports.has(p & 0xffff) ? ports.get(p & 0xffff) : 0xff),
    writePort: (p, v) => { writes.push([p & 0xffff, v & 0xff]); }
  };
  const cpu = new Z80(bus);
  cpu.f = 0;
  return { cpu, mem, ports, writes };
}

function run(cpu, mem, pc, bytes, steps) {
  mem.set(bytes, pc);
  cpu.pc = pc;
  for (let i = 0; i < steps; i++) cpu.step();
}

// --- Z80 ---------------------------------------------------------------
check('LD A,n / ADD A,n', () => {
  const { cpu, mem } = makeCPU();
  run(cpu, mem, 0x8000, [0x3e, 0x12, 0xc6, 0x34], 2);
  eq(cpu.a, 0x46, 'A');
  eq(cpu.f, 0x00, 'F');
  eq(cpu.ts, 14, 'cycles');
});

check('ADD A,n carries and sets Z, H and overflow', () => {
  const { cpu, mem } = makeCPU();
  run(cpu, mem, 0x8000, [0x3e, 0x01, 0xc6, 0xff], 2);
  eq(cpu.a, 0x00, 'A');
  eq(cpu.f, 0x51, 'F');
});

check('SUB n sets S, C and N', () => {
  const { cpu, mem } = makeCPU();
  run(cpu, mem, 0x8000, [0x3e, 0x10, 0xd6, 0x20], 2);
  eq(cpu.a, 0xf0, 'A');
  eq(cpu.f, 0xa3, 'F');
});

check('DAA after ADD fixes up BCD', () => {
  const { cpu, mem } = makeCPU();
  run(cpu, mem, 0x8000, [0x3e, 0x15, 0xc6, 0x27, 0x27], 3);
  eq(cpu.a, 0x42, 'A');
  eq(cpu.f, 0x14, 'F');
});

check('INC B wraps to zero with H and Z', () => {
  const { cpu, mem } = makeCPU();
  cpu.f = 0;
  run(cpu, mem, 0x8000, [0x06, 0xff, 0x04], 2);
  eq(cpu.b, 0x00, 'B');
  eq(cpu.f, 0x50, 'F');
});

check('DEC B borrows from zero', () => {
  const { cpu, mem } = makeCPU();
  run(cpu, mem, 0x8000, [0x06, 0x00, 0x05], 2);
  eq(cpu.b, 0xff, 'B');
  eq(cpu.f, 0xba, 'F');
});

check('LD (nn),HL then LD BC,(nn)', () => {
  const { cpu, mem } = makeCPU();
  run(cpu, mem, 0x8000, [
    0x21, 0x34, 0x12,
    0x22, 0x00, 0x90,
    0xed, 0x4b, 0x00, 0x90
  ], 3);
  eq(mem[0x9000], 0x34, 'low byte');
  eq(mem[0x9001], 0x12, 'high byte');
  eq(cpu.bc(), 0x1234, 'BC');
});

check('CB RLC A', () => {
  const { cpu, mem } = makeCPU();
  run(cpu, mem, 0x8000, [0x3e, 0x81, 0xcb, 0x07], 2);
  eq(cpu.a, 0x03, 'A');
  eq(cpu.f, 0x05, 'F');
});

check('CB RR A with carry in', () => {
  const { cpu, mem } = makeCPU();
  run(cpu, mem, 0x8000, [0x3e, 0x01, 0x37, 0xcb, 0x1f], 3);
  eq(cpu.a, 0x80, 'A');
  eq(cpu.f & 0x01, 0x01, 'carry');
});

check('CB SRL A', () => {
  const { cpu, mem } = makeCPU();
  run(cpu, mem, 0x8000, [0x3e, 0x03, 0xcb, 0x3f], 2);
  eq(cpu.a, 0x01, 'A');
});

check('LDIR copies three bytes', () => {
  const { cpu, mem } = makeCPU();
  mem[0x9000] = 0x11; mem[0x9001] = 0x22; mem[0x9002] = 0x33;
  mem.set([0x21, 0x00, 0x90, 0x11, 0x00, 0xa0, 0x01, 0x03, 0x00, 0xed, 0xb0], 0x8000);
  cpu.pc = 0x8000;
  for (let i = 0; i < 6; i++) cpu.step();
  eq(cpu.bc(), 0x0000, 'BC');
  eq(mem[0xa000], 0x11, 'first byte');
  eq(mem[0xa002], 0x33, 'third byte');
});

check('DJNZ loops until B is zero', () => {
  const { cpu, mem } = makeCPU();
  mem.set([0x06, 0x03, 0x10, 0xfe, 0x00], 0x8000);
  cpu.pc = 0x8000;
  for (let i = 0; i < 4; i++) cpu.step();
  eq(cpu.b, 0x00, 'B');
  eq(cpu.pc, 0x8004, 'PC');
});

check('CALL and RET keep the stack straight', () => {
  const { cpu, mem } = makeCPU();
  cpu.sp = 0xff00;
  mem.set([0xcd, 0x00, 0x90], 0x8000);
  mem[0x9000] = 0xc9;
  cpu.pc = 0x8000;
  cpu.step();
  eq(cpu.pc, 0x9000, 'PC after CALL');
  eq(cpu.sp, 0xfeFE, 'SP after CALL');
  cpu.step();
  eq(cpu.pc, 0x8003, 'PC after RET');
  eq(cpu.sp, 0xff00, 'SP after RET');
});

check('PUSH and POP AF', () => {
  const { cpu, mem } = makeCPU();
  cpu.a = 0x12; cpu.f = 0x34; cpu.sp = 0xff00;
  run(cpu, mem, 0x8000, [0xf5, 0x01, 0x00, 0x00, 0xf1], 3);
  eq(cpu.a, 0x12, 'A');
  eq(cpu.f, 0x34, 'F');
  eq(cpu.sp, 0xff00, 'SP');
});

check('EX DE,HL and EXX swap registers', () => {
  const { cpu, mem } = makeCPU();
  cpu.d = 0x12; cpu.e = 0x34; cpu.h = 0x56; cpu.l = 0x78;
  run(cpu, mem, 0x8000, [0xeb], 1);
  eq(cpu.de(), 0x5678, 'DE');
  eq(cpu.hl(), 0x1234, 'HL');

  cpu.b = 0x01; cpu.b_ = 0x02;
  run(cpu, mem, 0x8000, [0xd9], 1);
  eq(cpu.b, 0x02, 'B after EXX');
  eq(cpu.b_, 0x01, "B' after EXX");
});

check('LD (IX+d),n and LD A,(IX+d)', () => {
  const { cpu, mem } = makeCPU();
  cpu.ix = 0x9000;
  run(cpu, mem, 0x8000, [0xdd, 0x36, 0x05, 0xab], 1);
  eq(mem[0x9005], 0xab, 'memory');
  run(cpu, mem, 0x8000, [0xdd, 0x7e, 0x05], 1);
  eq(cpu.a, 0xab, 'A');
});

// With a DD prefix, H and L only become IXH and IXL when the instruction does
// not go through (IX+d): LD L,(IX+d) must leave IX as it was.
check('LD L,(IX+d) and LD (IX+d),H keep IX', () => {
  const { cpu, mem } = makeCPU();
  cpu.ix = 0x9000;
  cpu.h = 0x11;
  mem[0x9003] = 0x8b;
  run(cpu, mem, 0x8000, [0xdd, 0x6e, 0x03], 1);
  eq(cpu.l, 0x8b, 'L');
  eq(cpu.h, 0x11, 'H is untouched');
  eq(cpu.ix, 0x9000, 'IX after LD L,(IX+d)');

  mem[0x9004] = 0x40;
  run(cpu, mem, 0x8000, [0xdd, 0x66, 0x04], 1);
  eq(cpu.h, 0x40, 'H');
  eq(cpu.ix, 0x9000, 'IX after LD H,(IX+d)');

  run(cpu, mem, 0x8000, [0xdd, 0x74, 0x06], 1);
  eq(mem[0x9006], 0x40, 'memory written from H');
  eq(cpu.ix, 0x9000, 'IX after LD (IX+d),H');
});

check('ADD IX,BC', () => {
  const { cpu, mem } = makeCPU();
  cpu.ix = 0x1000; cpu.b = 0x02; cpu.c = 0x00; cpu.f = 0;
  run(cpu, mem, 0x8000, [0xdd, 0x09], 1);
  eq(cpu.ix, 0x1200, 'IX');
});

check('DD CB BIT 0,(IX+d)', () => {
  const { cpu, mem } = makeCPU();
  cpu.ix = 0x9000;
  mem[0x9005] = 0xab;
  cpu.f = 0;
  run(cpu, mem, 0x8000, [0xdd, 0xcb, 0x05, 0x46], 1);
  eq(cpu.f, 0x10, 'F');
});

check('DD CB RLC (IX+d) writes memory', () => {
  const { cpu, mem } = makeCPU();
  cpu.ix = 0x9000;
  mem[0x9005] = 0x81;
  run(cpu, mem, 0x8000, [0xdd, 0xcb, 0x05, 0x06], 1);
  eq(mem[0x9005], 0x03, 'memory');
});

check('IN A,(n) reads the port', () => {
  const { cpu, mem, ports } = makeCPU();
  cpu.a = 0x12;
  ports.set(0x12fe, 0x5a);
  run(cpu, mem, 0x8000, [0xdb, 0xfe], 1);
  eq(cpu.a, 0x5a, 'A');
});

check('OUT (n),A writes the port', () => {
  const { cpu, mem, writes } = makeCPU();
  cpu.a = 0x12;
  run(cpu, mem, 0x8000, [0xd3, 0xfe], 1);
  eq(writes.length, 1, 'writes');
  eq(writes[0][0], 0x12fe, 'port');
  eq(writes[0][1], 0x12, 'value');
});

check('NEG A', () => {
  const { cpu, mem } = makeCPU();
  cpu.a = 0x01;
  run(cpu, mem, 0x8000, [0xed, 0x44], 1);
  eq(cpu.a, 0xff, 'A');
  eq(cpu.f, 0xbb, 'F');
});

check('LD A,I copies I and sets parity from IFF2', () => {
  const { cpu, mem } = makeCPU();
  cpu.i = 0x40;
  cpu.iff2 = 1;
  run(cpu, mem, 0x8000, [0xed, 0x57], 1);
  eq(cpu.a, 0x40, 'A');
  eq((cpu.f & 0x04) !== 0, true, 'parity');
});

check('IM 1 interrupt pushes PC and jumps to 0x38', () => {
  const { cpu, mem } = makeCPU();
  cpu.sp = 0xff00;
  cpu.pc = 0x8123;
  cpu.iff1 = 1; cpu.iff2 = 1; cpu.im = 1;
  cpu.intRequested = true;
  cpu.step();
  eq(cpu.pc, 0x0038, 'PC');
  eq(cpu.sp, 0xfefe, 'SP');
  eq(mem[0xfefe], 0x23, 'low PC');
  eq(mem[0xfeff], 0x81, 'high PC');
  eq(cpu.iff1, 0, 'IFF1');
});

check('IM 2 interrupt reads the vector from I', () => {
  const { cpu, mem } = makeCPU();
  cpu.sp = 0xff00;
  cpu.pc = 0x8123;
  cpu.i = 0x40;
  mem[0x40ff] = 0x00;
  mem[0x4100] = 0x90;
  cpu.iff1 = 1; cpu.iff2 = 1; cpu.im = 2;
  cpu.intRequested = true;
  cpu.step();
  eq(cpu.pc, 0x9000, 'PC');
  eq(cpu.sp, 0xfefe, 'SP');
});

check('DI then EI delays interrupt acceptance by one instruction', () => {
  const { cpu, mem } = makeCPU();
  mem.set([0xfb, 0x00], 0x8000); // EI, NOP
  cpu.pc = 0x8000;
  cpu.iff1 = 0;
  cpu.step(); // EI
  eq(cpu.iff1, 1, 'IFF1 after EI');
  cpu.intRequested = true;
  cpu.step(); // the NOP runs first
  eq(cpu.pc, 0x8002, 'PC at the NOP');
  cpu.step(); // now the interrupt is taken
  eq(cpu.pc, 0x0038, 'PC in the interrupt routine');
});

check('HALT stops until an interrupt arrives', () => {
  const { cpu, mem } = makeCPU();
  mem[0x8000] = 0x76;
  cpu.pc = 0x8000;
  cpu.iff1 = 1; cpu.im = 1; cpu.sp = 0xff00;
  cpu.step();
  eq(cpu.halted, true, 'halted');
  const before = cpu.ts;
  cpu.step();
  eq(cpu.ts - before, 4, 'halt cycles');
  cpu.intRequested = true;
  cpu.step();
  eq(cpu.halted, false, 'halted after interrupt');
  eq(cpu.pc, 0x0038, 'PC');
});

// --- tape ----------------------------------------------------------------
check('TAP parsing builds pilot, sync and data pulses', () => {
  const tape = new Tape();
  // One block: length 4, flag 0x00, three data bytes.
  const tap = new Uint8Array([0x04, 0x00, 0x00, 0xaa, 0x55, 0xff]);
  tape.loadTAP(tap, 'test.tap');
  if (!tape.inserted) throw new Error('tape not inserted');
  eq(tape.durations.length, 8063 + 2 + 4 * 8 * 2 + 1, 'segments');
  eq(tape.levels[0], 1, 'first level');
  eq(tape.durations[0], 2168, 'pilot pulse');
  eq(tape.durations[8063], 667, 'sync 1');
  eq(tape.durations[8064], 735, 'sync 2');
  eq(tape.progress(), 0, 'progress');
});

check('Tape EAR level follows its timeline', () => {
  const tape = new Tape();
  tape.loadTAP(new Uint8Array([0x04, 0x00, 0x00, 0xaa, 0x55, 0xff]), 'test.tap');
  tape.play(0);
  eq(tape.update(1000), 1, 'inside the first pilot pulse');
  eq(tape.update(3000), 0, 'inside the second pilot pulse');
  eq(tape.playing, true, 'playing');
});

check('Tape rewinds and replays', () => {
  const tape = new Tape();
  tape.loadTAP(new Uint8Array([0x04, 0x00, 0x00, 0xaa, 0x55, 0xff]), 'test.tap');
  tape.play(0);
  tape.update(5000000);
  tape.rewind();
  eq(tape.pos, -1, 'position');
  eq(tape.playing, false, 'playing');
  tape.play(100);
  eq(tape.level, 1, 'level');
  eq(tape.nextEdge, 100 + 2168, 'next edge');
});

// --- AY ------------------------------------------------------------------
check('AY chip steps its tone counters', () => {
  const ay = new AY();
  ay.write(false, 0);   // select register 0
  ay.write(true, 5);    // tone period low = 5
  ay.write(false, 7);
  ay.write(true, 0x38); // tone on, noise off
  ay.write(false, 8);
  ay.write(true, 15);   // channel A volume
  const seen = new Set();
  for (let i = 0; i < 20; i++) {
    const out = ay.step(20);
    if (out < -1 || out > 1) throw new Error('output out of range: ' + out);
    seen.add(out.toFixed(3));
  }
  if (seen.size < 2) throw new Error('the tone did not change the output');
});

check('AY register writes and reads back', () => {
  const ay = new AY();
  ay.write(false, 9);
  ay.write(true, 0x0f);
  eq(ay.read(false), 0x0f, 'value through the select port');
  eq(ay.read(true), 0x0f, 'value through the data port');
  eq(ay.regs[9], 0x0f, 'register 9');
  ay.write(false, 10);
  ay.write(true, 0x1f);
  eq(ay.read(true), 0x1f, 'register 10');
  eq(ay.regs[9], 0x0f, 'register 9 is unchanged');
});

// --- machine --------------------------------------------------------------
check('Machine boots, runs a frame and renders', () => {
  const m = new Machine();
  m.is128 = false;
  m.updatePages();
  m.runFrame();
  if (m.z80.ts < 69000) throw new Error('the frame did not run 69888 T-states: ' + m.z80.ts);
  const pixels = new Uint32Array(448 * 312);
  m.render(pixels, false);
  if (pixels[0] === undefined) throw new Error('no pixels rendered');
});

// The machine is clocked at 3.5 MHz and the card asks for 48,000 samples a
// second: a frame is 69,888 T-states, which is 958.464 samples. The
// instruction that crosses a frame's end runs a few T-states past it, and the
// next frame starts where the last one's 69,888 ended rather than where the
// CPU stood: started from the CPU's own place, those past were counted every
// frame, and the machine made 48,014 samples a second where the card asks for
// 48,000 — the queue filled past the trim and 2,451 samples were dropped. A
// ten T-state instruction is run here because it does not divide a frame, so
// every frame ends inside one.
check('A frame is 69,888 T-states long, not an instruction past its end', () => {
  const m = new Machine();
  m.is128 = false;
  m.updatePages();
  // LD HL,nn, ten T-states each, through the RAM a 48K maps from 0x4000 up:
  // 69,888 is not a multiple of ten, so a frame ends in the middle of one.
  for (let i = 0; i < 49152; i += 3) m.ram[i] = 0x21;
  m.z80.pc = 0x4000;
  m.sampleRate = 48000;
  m.tsPerSample = 3500000 / 48000;
  let samples = 0;
  m.onSample = () => samples++;
  const frames = 500;
  for (let i = 0; i < frames; i++) m.runFrame();
  eq(m.frameStartTs, frames * 69888, 'the frame boundaries');
  const over = m.z80.ts - m.frameStartTs;
  eq(over >= 0 && over < 30, true, 'the last instruction past the frame: ' + over);
  const seconds = frames * 69888 / 3500000;
  const rate = samples / seconds;
  eq(Math.abs(rate - 48000) < 1, true, 'samples a second: ' + rate.toFixed(2));
});

check('ULA border writes are remembered for the frame', () => {
  const m = new Machine();
  m.updatePages();
  m.frameStartTs = m.z80.ts;
  m.bCount = 0;
  m.writePort(0x00fe, 0x02);
  eq(m.border, 2, 'border');
  eq(m.bCount, 1, 'events');
  eq(m.bCols[0], 2, 'recorded colour');
});

check('ULA beeper follows bit 4 of port 0xFE', () => {
  const m = new Machine();
  m.writePort(0x00fe, 0x10);
  eq(m.beeper, 1, 'beeper on');
  m.writePort(0x00fe, 0x00);
  eq(m.beeper, 0, 'beeper off');
});

// The machine hands the card one sample for every tsPerSample T-states it runs,
// and the beeper is what that sample is made from: a machine that makes no
// sample is a game with no sound at all, however it writes the speaker. A step
// of 76 T-states is one sample at 48 kHz, so four thousand steps are a frame's
// worth of sound, and the speaker on is every sample on.
check('The beeper is heard in the samples the machine makes', () => {
  const m = new Machine();
  m.updatePages();
  m.sampleRate = 48000;
  m.tsPerSample = 3500000 / 48000;
  const samples = [];
  m.onSample = (s) => samples.push(s);
  m.writePort(0x00fe, 0x10);             // the speaker, bit 4 of port 0xFE
  for (let i = 0; i < 4000; i++) {
    m.z80.ts += 76;                       // a step of the machine at a time
    m.produceSamples();
  }
  eq(samples.length > 1000, true, 'samples made: ' + samples.length);
  const on = samples.filter((s) => s > 0.2).length;
  eq(on > samples.length / 2, true, 'samples on the speaker: ' + on);
  m.writePort(0x00fe, 0x00);             // and the speaker off again
  const before = samples.length;
  for (let i = 0; i < 4000; i++) {
    m.z80.ts += 76;
    m.produceSamples();
  }
  const off = samples.slice(before).filter((s) => s > 0.2).length;
  eq(off, 0, 'samples off the speaker: ' + off);
});

// The card's queue is what is heard: a sample written is a sample pulled, and a
// queue that is never pulled is a game with no sound, however the machine makes
// it. The card is pumped here by hand, as the sound card pumps it.
check("The card's queue hands back what it was given", () => {
  const card = new AudioOutput();
  // The card's own rate is the browser's, so the queue's length is its own: the
  // samples written are the samples pulled whatever the rate it is given. The
  // tone written is a square wave of the notes the games play, which the card's
  // low pass keeps; a sample at the card's own Nyquist is a harmonic its low
  // pass takes away, and is not what a note is made of.
  const half = Math.max(1, Math.round(card.sampleRate / 200)); // 100 Hz, a note
  for (let i = 0; i < 480; i++) card.write((Math.floor(i / half) & 1) ? 1 : -1);
  eq(card.buffered() > 0, true, 'the queue holds samples: ' + card.buffered());
  const out = new Float32Array(480);
  card.pump(out);
  let peak = 0;
  for (let i = 0; i < out.length; i++) peak = Math.max(peak, Math.abs(out[i]));
  eq(peak > 0.05, true, 'the tone the queue played: ' + peak.toFixed(3));
  eq(card.stats.missing, 0, 'samples missing: ' + card.stats.missing);
});

// A pull that falls inside a late animation frame finds every sample it asks
// for: the cushion is the debt the loop in main.js keeps — twelve frames of
// the machine's own fifty, 240 ms — and a pull of 1,024 samples more. A
// cushion of 80 ms was drained by a frame that came 82 ms late, and the report
// read the queue low at 9 ms with two pulls 714 samples short.
check('The cushion covers a late frame the loop pays back', () => {
  const card = new AudioOutput();
  card.ctx = { sampleRate: 48000, state: 'running' };
  card.ring = new Float32Array(card.sampleRate * 2);
  card.writePos = 0;
  card.readPos = 0;
  card.prime();
  const debt = 12 * (69888 / 3500);
  const pulls = Math.ceil(debt * card.sampleRate / 1000 / 1024);
  const out = new Float32Array(1024);
  for (let i = 0; i < pulls; i++) card.pump(out);
  eq(card.stats.missing, 0, 'samples missing: ' + card.stats.missing);
  eq(card.buffered() > 0, true, 'the queue still holds: ' + card.buffered());
});

// The samples the machine writes while the card is away are dropped when it is
// given back: left in the queue, the sound comes back that much behind the
// picture, and the trim drops a block of them anyway. The cushion is put back,
// so what is made from the return on is what is heard.
check('The samples made while the card was away are dropped on its return', () => {
  const card = new AudioOutput();
  card.ctx = { sampleRate: 48000, state: 'interrupted' };
  card.prime();
  card.notePlay(false, 400);             // 0.4 s of the card away
  for (let i = 0; i < 19200; i++) card.write(i % 2 ? 0.5 : -0.5);
  eq(card.buffered() > card.cushionSamples(), true, 'the queue grew while away');
  card.notePlay(true, 20);                // given back
  eq(card.buffered(), card.cushionSamples(), 'the cushion is put back');
  eq(card.stats.dropped, 0, 'nothing left to the trim: ' + card.stats.dropped);
  eq(card.stats.awaySpells, 1, 'one spell away: ' + card.stats.awaySpells);
});

check('CPU writes the border through port 0xFE', () => {
  const m = new Machine();
  m.updatePages();
  m.ram.set([
    0x3e, 0x02,     // LD A,2
    0xd3, 0xfe,      // OUT (0xFE),A
    0x3e, 0x05,     // LD A,5
    0xd3, 0xfe,      // OUT (0xFE),A
    0x18, 0xf8      // JR back to LD A,5
  ], 0x4000);
  m.z80.pc = 0x8000;
  m.z80.sp = 0xff00;
  for (let i = 0; i < 8; i++) m.z80.step();
  eq(m.border, 5, 'border');
  if (m.bCount < 2) throw new Error('border changes were not recorded');
});

check('CPU reads the keyboard through port 0xFE', () => {
  const m = new Machine();
  m.updatePages();
  m.ram.set([
    0xed, 0x78,          // IN A,(C)
    0x32, 0x00, 0x90,   // LD (0x9000),A
    0x76                 // HALT
  ], 0x4000);
  m.z80.b = 0xbf;
  m.z80.c = 0xfe;
  m.z80.pc = 0x8000;
  m.z80.sp = 0xff00;
  m.keys[6] = 0x01; // ENTER held
  m.z80.step();
  m.z80.step();
  eq(m.read(0x9000) & 0x01, 0x00, 'ENTER reads as pressed');
  eq(m.read(0x9000) & 0x08, 0x08, 'J reads as released');
});

check('Paper renders ink and paper colours', () => {
  const m = new Machine();
  m.updatePages();
  m.ramPages[0][0] = 0xff;        // first eight pixels are ink
  m.ramPages[0][0x1800] = 0x07;   // white ink, black paper, no bright
  const pixels = new Uint32Array(448 * 312);
  m.render(pixels, false);
  eq(pixels[64 * 448 + 96], 0xffd7d7d7, 'ink pixel');
  eq(pixels[2 * 448 + 2], 0xffd7d7d7, 'border pixel');
});

check('A boot ROM at 0x0000 runs and paints the screen', () => {
  const m = new Machine();
  const rom = new Uint8Array(16384);
  rom.set([
    0x21, 0x00, 0x40,   // LD HL,0x4000
    0x36, 0xff,          // LD (HL),0xFF
    0x21, 0x00, 0x58,   // LD HL,0x5800
    0x36, 0x07,          // LD (HL),0x07
    0x18, 0xfe           // JR to itself
  ], 0);
  m.setROMs(rom, null);
  m.setMachine(48);
  m.runFrame();
  eq(m.z80.pc, 0x000a, 'the ROM spun on its loop');
  const pixels = new Uint32Array(448 * 312);
  m.render(pixels, false);
  eq(pixels[64 * 448 + 96], 0xffd7d7d7, 'ink pixel from the ROM');
});

check('Keyboard rows are readable through port 0xFE', () => {
  const m = new Machine();
  // J is row 6, bit 3; reading with only row 6 selected returns bit 3 clear.
  m.keys[6] = 1 << 3;
  const v = m.readPort(0xbffe);
  eq((v & 0x08) === 0, true, 'J pressed');
  eq((v & 0x01) === 0, false, 'ENTER not pressed');
});

// The keys that ask for a load come from the editor, not from the machine: a 128
// in 48 BASIC types 48 BASIC's own keywords, since J is LOAD there, and only the
// 128's editor takes the letters, since it inserts them as they are typed. The
// ENTER that runs the command is typed by the caller, once it is on the edit line.
check('The load keys follow the editor that is running', () => {
  const seq = (steps) => steps.map((keys) => keys.join('+')).join(' ');
  eq(seq(loadSequence(false)), 'j sym+p sym+p', '48 BASIC');
  eq(seq(loadSequence(true)), 'l o a d space sym+p sym+p', '128 editor');
});

// The machine keeps a picture and no text, so what a ROM has put on the screen is
// read back by matching each cell against its character set: an eight-byte glyph
// for every character from the space (+20) onwards. Reading the set from the
// wrong place in the ROM names every character as another, and neither the prompt
// nor the LOAD "" that was typed would be recognised on the screen at all.
check("A screen is read from the ROM's own character set", () => {
  const rom = new Uint8Array(16384);
  const glyph = [0x18, 0x24, 0x42, 0x7e, 0x42, 0x42, 0x42, 0x00]; // 'A'
  rom.set(glyph, 0x3d00 + (0x41 - 0x20) * 8);
  const m = new Machine();
  m.setROMs(rom, null);
  m.setMachine(48);
  m.updatePages();
  const scr = m.ramPages[0];
  for (let i = 0; i < 8; i++) scr[i << 8] = glyph[i];  // the cell at 0, 0
  eq(m.screenText()[0], 'A', 'the character in the cell');
});

// A ROM is known by the words in it, and each of its messages ends on a
// character with the top bit set, which is where the ROM's printing stops: that
// bit has to be read off first, or a 48 BASIC ROM is a ROM of no known words and
// no LOAD "" is ever typed at it.
check('A ROM is known by the words in it', () => {
  const put = (rom, words, at) => {
    for (let i = 0; i < words.length; i++) {
      rom[at + i] = words.charCodeAt(i) | (i === words.length - 1 ? 0x80 : 0);
    }
    return rom;
  };
  eq(romKind(put(new Uint8Array(16384), 'Nonsense in BASIC', 0x1000)), '48', '48 BASIC');
  eq(romKind(put(new Uint8Array(16384), '128 BASIC', 0x1000)), '128', 'the 128 editor ROM');
  // 128 BASIC's reports are 48 BASIC's and more, so the ROM that holds both is
  // the 128's editor ROM and not a 48 BASIC.
  const editor = put(new Uint8Array(16384), 'Nonsense in BASIC', 0x1000);
  put(editor, 'Calculator', 0x1200);
  eq(romKind(editor), '128', "the 128 editor ROM, whose errors are 48 BASIC's too");
  eq(romKind(new Uint8Array(16384)), 'other', 'a ROM of no known words');
});

check('128K paging moves RAM banks through port 0x7FFD', () => {
  const m = new Machine();
  m.is128 = true;
  m.updatePages();
  m.ramPages[1][0] = 0x5a;
  m.writePort(0x7ffd, 0x01);
  eq(m.read(0xc000), 0x5a, 'paged bank at 0xC000');
  eq(m.pages[1] === m.ramPages[5], true, 'page 5 at 0x4000');
  m.writePort(0x7ffd, 0x21); // lock paging
  m.writePort(0x7ffd, 0x00);
  eq(m.ramBank, 1, 'paging is locked');
});

// A 128-only program is loaded through the 128 editor ROM's LD-BYTES, which sits
// where 48 BASIC keeps it. Without recognising that loop the machine would crawl
// through the load at 50 Hz and never start a tape that has run out.
check('A 128 editor ROM load is recognised like 48 BASIC', () => {
  const m = new Machine();
  m.setROMs(null, new Uint8Array(16384));
  m.setMachine(128);
  m.tape.loadTAP(new Uint8Array([0x04, 0x00, 0x00, 0xaa, 0x55, 0xff]), 'test.tap');
  m.tape.play(0);
  m.z80.pc = 0x0558; // inside the editor ROM's LD-BYTES
  m.startTapeIfWanted();
  eq(m.loading, true, 'the load is raced');
  m.z80.pc = 0x4000; // the game's own code, which is left alone
  m.startTapeIfWanted();
  eq(m.loading, false, 'a game is not a load');
});

check('Save state round trips through JSON', () => {
  const m = new Machine();
  m.updatePages();
  m.writePort(0x00fe, 0x05);
  m.z80.a = 0x42;
  m.z80.pc = 0x8123;
  m.z80.ts = 123456;
  m.ramPages[0][0x1234] = 0x99;
  const json = JSON.stringify(m.saveState());
  const m2 = new Machine();
  m2.loadState(JSON.parse(json));
  eq(m2.z80.a, 0x42, 'A');
  eq(m2.z80.pc, 0x8123, 'PC');
  eq(m2.z80.ts, 123456, 'T-states');
  eq(m2.ramPages[0][0x1234], 0x99, 'RAM');
  eq(m2.border, 5, 'border');
});

// A v1 .z80 file holds the 48K as one block, and the PC is the one in its
// header: it is not pushed on the stack, as it is in a .sna.
check('A v1 .z80 snapshot starts at the PC in its header', () => {
  const file = new Uint8Array(30 + 49152);
  file[6] = 0x34; file[7] = 0x12;              // PC = 0x1234
  file[8] = 0x00; file[9] = 0xff;              // SP = 0xff00
  file[27] = 1; file[28] = 1; file[29] = 1;     // interrupts on, IM 1
  file[30] = 0x76;                              // a HALT at 0x4000
  const m = new Machine();
  m.setMachine(48);
  loadZ80(m, file);
  eq(m.z80.pc, 0x1234, 'PC');
  eq(m.z80.sp, 0xff00, 'SP');
  eq(m.z80.iff1, 1, 'IFF1');
  eq(m.z80.im, 1, 'interrupt mode');
  eq(m.read(0x4000), 0x76, 'the memory at 0x4000');
});

// A v2 or v3 .z80 file holds its memory a 16 KB page at a time, each block
// with the length of its data and the number of its page in front of it: page 8
// is 0x4000-0x7FFF, page 4 is 0x8000-0xBFFF and page 5 is 0xC000-0xFFFF.
check('A v2 .z80 snapshot loads its pages where they belong', () => {
  const extLen = 23;
  const header = new Uint8Array(32 + extLen);
  header[30] = extLen;                            // the extended header's length
  header[32] = 0x00; header[33] = 0x80;           // PC = 0x8000
  header[34] = 0;                                  // a 48K
  const pages = [];
  const addPage = (num, value) => {
    const block = new Uint8Array(3 + 16384);
    block[0] = 0xff; block[1] = 0xff;                // 16384 bytes, not compressed
    block[2] = num;
    block.fill(value, 3);
    pages.push(block);
  };
  addPage(4, 0x11);
  addPage(5, 0x22);
  addPage(8, 0x33);
  const file = new Uint8Array(header.length + pages.length * (3 + 16384));
  file.set(header);
  let pos = header.length;
  for (const block of pages) { file.set(block, pos); pos += block.length; }
  const m = new Machine();
  m.setMachine(48);
  loadZ80(m, file);
  eq(m.read(0x4000), 0x33, 'the page at 0x4000');
  eq(m.read(0x8000), 0x11, 'the page at 0x8000');
  eq(m.read(0xc000), 0x22, 'the page at 0xC000');
  eq(m.z80.pc, 0x8000, 'PC');
});

// A 128K .sna keeps the banks the 48K map does not hold after it, and in the
// order the format keeps them: from bank 0 upwards, with the paged bank left out.
// A file read in another order leaves a game's own pictures — the sprites it
// draws, its hero and its panel — in a bank it never looks at, so a level was
// drawn with no hero in it at all.
check('A 128K .sna loads the banks its map does not hold', () => {
  const extra = [0, 1, 3, 4, 7];
  const file = new Uint8Array(27 + 49152 + 4 + extra.length * 16384);
  file[27] = 0x55;                             // bank 5, at 0x4000
  file[27 + 16384] = 0x22;                     // bank 2, at 0x8000
  file[27 + 32768] = 0x66;                     // the paged bank, at 0xC000
  const base = 27 + 49152;
  file[base] = 0x00; file[base + 1] = 0x80;     // PC = 0x8000
  file[base + 2] = 0x16;                        // bank 6 paged, on 48 BASIC
  extra.forEach((bank, at) => { file[base + 4 + at * 16384] = 0x10 | bank; });
  const m = new Machine();
  loadSNA(m, file);
  eq(m.is128, true, 'a 128K machine');
  eq(m.read(0x4000), 0x55, 'bank 5 at 0x4000');
  eq(m.read(0x8000), 0x22, 'bank 2 at 0x8000');
  eq(m.read(0xc000), 0x66, 'the paged bank at 0xC000');
  for (const bank of extra) {
    eq(m.ramPages[bank][0], 0x10 | bank, 'bank ' + bank);
  }
  eq(m.z80.pc, 0x8000, 'PC');
  eq(m.romSel, 1, '48 BASIC is paged');
});

// A game restored from a snapshot is paced by the frame interrupt like one that
// was loaded from a tape: it sits in its HALT until the frame's interrupt comes,
// so it moves on once a frame instead of as fast as the CPU can run, and the
// stick it reads through port 0x1F is the one the joystick is holding.
check('A .z80 snapshot game is paced by the frame interrupt', () => {
  const header = new Uint8Array(32 + 23);
  header[8] = 0xff; header[9] = 0xff;              // SP = 0xFFFF
  header[10] = 0x90;                                 // I: the table is at 0x90FF
  header[27] = 1; header[28] = 1;                    // interrupts on
  header[29] = 2;                                    // IM 2
  header[30] = 23;                                   // the extended header's length
  header[32] = 0x00; header[33] = 0x80;              // PC = 0x8000
  header[34] = 0;                                    // a 48K

  const block = (num) => {
    const b = new Uint8Array(3 + 16384);
    b[0] = 0xff; b[1] = 0xff;                        // 16384 bytes, not compressed
    b[2] = num;
    return b;
  };
  const page4 = block(4);
  const code = page4.subarray(3);                    // 0x8000: the game's own code
  code.set([
    0x00,                                            // NOP, so the first frame starts at DI
    0xf3,                                            // DI
    0x3e, 0x90,                                      // LD A,0x90
    0xed, 0x47,                                      // LD I,A
    0xed, 0x5e,                                      // IM 2
    0xfb,                                            // EI
    0x76,                                            // HALT
    0xdb, 0x1f,                                      // IN A,(0x1F) — the joystick
    0x32, 0x10, 0xa0,                                 // LD (0xA010),A
    0x18, 0xf7                                       // JR back to the HALT
  ], 0);
  // The handler at 0x9000 counts the frames the game is given.
  code.set([
    0x2a, 0x00, 0xa0,                                 // LD HL,(0xA000)
    0x23,                                             // INC HL
    0x22, 0x00, 0xa0,                                 // LD (0xA000),HL
    0xfb,                                             // EI
    0xc9                                              // RET
  ], 0x1000);
  code[0x10ff] = 0x00;                                // the IM 2 vector, low byte
  code[0x1100] = 0x90;                                // and high byte

  const file = new Uint8Array(header.length + 3 * (3 + 16384));
  file.set(header);
  file.set(page4, header.length);
  file.set(block(5), header.length + 3 + 16384);
  file.set(block(8), header.length + 2 * (3 + 16384));

  const m = new Machine();
  m.setMachine(48);
  loadZ80(m, file);
  eq(m.z80.pc, 0x8000, 'PC');
  eq(m.z80.im, 2, 'interrupt mode');
  eq(m.z80.iff1, 1, 'interrupts on');
  m.kempston = 1;                                     // the stick held right
  for (let i = 0; i < 50; i++) m.runFrame();
  eq(m.read(0xa000) | (m.read(0xa001) << 8), 50, 'the frames the game was given');
  eq(m.read(0xa010), 1, 'the joystick the game read');
});

// The Kempston interface decodes A5 alone: the stick answers on 0x1F and on every
// other port that leaves that bit low, 0xDF among them. A port it does not answer
// on reads the floating bus, which is every direction and FIRE at once.
check('The Kempston stick answers where A5 is low', () => {
  const m = new Machine();
  m.kempston = 0x01; // right
  eq(m.readPort(0x001f), 0x01, 'port 0x1F');
  eq(m.readPort(0x00df), 0x01, 'port 0xDF, which also leaves A5 low');
  eq(m.readPort(0x007f), 0xff, 'a port the stick does not answer on');
});

// A snapshot holds no keyboard and no stick of its own: one left down while it
// was picked must not be pressed into the game it restores, where it reads as a
// held direction and the player walks off on his own.
check('A .z80 load starts with nothing pressed', () => {
  const file = new Uint8Array(30 + 49152);
  file[6] = 0x34; file[7] = 0x12;                 // PC = 0x1234
  file[8] = 0x00; file[9] = 0xff;                 // SP = 0xff00
  file[27] = 1; file[28] = 1; file[29] = 1;
  const m = new Machine();
  m.setMachine(48);
  m.keys[7] = 0x01;                                 // SPACE left down
  m.kempston = 0x01;                                // the stick left right
  loadZ80(m, file);
  eq(m.keys[7], 0, 'the key is let go of');
  eq(m.kempston, 0, 'the stick is let go of');
});

// The menu shows what the stick is sending and the ports the game has read, so a
// game that will not be steered says whether it is not being given the stick, or
// asking for it somewhere else. The keyboard answers on many ports and is one line.
check('The machine notes the ports a program reads', () => {
  const m = new Machine();
  m.kempston = 0x01;
  m.readPort(0x001f);
  m.readPort(0xbffe);
  eq(m.inPorts.get(0x001f), 0x01, 'the stick, on port 0x1F');
  eq(m.inPorts.size, 2, 'the keyboard is one line with the stick');
  eq(m.inPorts.has(0x00fe), true, 'the keyboard, on its own line');
  m.reset();
  eq(m.inPorts.size, 0, 'a machine just reset has read nothing');
});

// --- debug report ----------------------------------------------------------
// The report and the live line over the picture are what the emulator says of a
// stutter or a tune that stops: a few seconds of the machine's own clock are
// made up here, with the frames its clock lost, a page held up and the crack in
// the card, and the two texts are read back for the part each names.
function fakeDebugRun() {
  const debug = new DebugLog();
  const audio = new AudioOutput();
  audio.ctx = { sampleRate: 48000, state: 'running' };
  // A turn of the clock every 20 ms: most of them run a frame of the machine,
  // and every forty-second one runs none, which is a machine short of its own
  // fifty a second, as one throwing frames away is.
  let made = 0;
  let frames = 0;
  for (let i = 0; i < 300; i++) {
    const now = 1000 + i * 20;
    const ran = i % 42 === 0 ? 0 : 1;
    frames += ran;
    debug.record(now, 1, ran, 0, true, false, false, false, 0);
    made += ran * 958;
    debug.second(made, 0, true);
  }
  // A debt the loop could not pay back three frames a turn, a page held up
  // longer than the loop keeps, and a pull that found the queue short.
  debug.drop(2, 'backlog');
  debug.held(1500);
  audio.stats.shorts = 1;
  audio.stats.missing = 46;
  audio.stats.primes = 3;
  audio.stats.reprimes = 1;
  const machine = {
    is128: false,
    z80: { pc: 0x5ccb },
    frameCount: frames,
    sampleRate: 48000,
    tsPerSample: 3500000 / 48000,
    loopAt: -1,
    loading: false,
    tapeWanted: false,
    ay: { regs: new Uint8Array(16), writes: 0, selected: 0 },
    beeper: 0,
    beeperFlips: 1000,
    border: 0,
    tape: null,
    read: () => 0
  };
  const state = {
    debug,
    machine,
    audio,
    settings: { volume: 0.8, scanlines: false, crop: false },
    roms: { rom48: true, rom128: false },
    samples: { count: made },
    paused: false,
    hidden: false
  };
  return { debug, audio, machine, state };
}

check('The debug report names the part behind a stutter', () => {
  const { state } = fakeDebugRun();
  const text = buildReport(state);
  eq(text.includes('DIAGNOSIS'), true, 'a verdict worked out from the numbers');
  eq(text.includes('LAST SECONDS'), true, 'the last seconds of play');
  eq(text.includes('at a debt over 12 frames'), true, 'the frames the clock lost');
  eq(text.includes('the page held up 1 time for 1.5 s'), true, 'the page held up');
  eq(text.includes('the sound cracked'), true, 'the crack in the card');
  eq(text.includes('the tune is the beeper'), true, 'the tune the beeper plays');
  eq(text.includes('the phone is not the limit'), true, 'a phone that keeps up');
});

// A late animation frame the machine paid back is not the phone being the
// limit: the report read 2 of the last 300 ticks over 50 ms late where a tick
// cost 0.3 ms and the machine ran its own 50.1 frames/s, and the queue fell
// to 9 ms against a cushion of 80 ms. The late frames drained the queue, so
// the diagnosis names the wait between them and the cushion it drained.
check('A late frame that was paid back is not the phone being the limit', () => {
  const { state } = fakeDebugRun();
  const debug = new DebugLog();
  const audio = new AudioOutput();
  audio.ctx = { sampleRate: 48000, state: 'running' };
  // Ten seconds of play with the machine's 501 frames run in it — the 50.08 a
  // second it owes — and the last 300 animation frames: 2 of them 70 ms late
  // and the rest at 18 ms. Two pulls found the queue at its 9 ms low, where
  // the cushion it was primed with is 280 ms.
  debug.ticks = 501;
  debug.frames = 501;
  debug.playMs = 10000;
  for (let i = 0; i < 300; i++) debug.rafMs.push(i === 10 || i === 200 ? 70 : 18);
  audio.stats.pumps = 400;
  audio.stats.shorts = 2;
  audio.stats.missing = 714;
  audio.stats.primes = 69;
  audio.stats.reprimes = 2;
  audio.stats.low = Math.round(9 * audio.sampleRate / 1000);
  const text = buildReport({ ...state, debug, audio });
  eq(text.includes('the phone is not the limit: 2 of the last 300 ticks came over 50 ms late and were paid back'),
    true, 'the phone that delayed the frames and not the machine');
  eq(text.includes('the queue fell to 9 ms where its cushion is 280 ms'), true, 'the cushion and its low');
  eq(text.includes('the longest wait between two animation frames was 70.0 ms'), true, 'the wait that drained it');
});

// The verdict on the samples is worked out from the same rounding as the line
// over it: the report read the machine making 47,992 samples/s where the card
// asks 48,000, 8 short a second, and a verdict that called that the 48,000 the
// card asks for contradicted it. The shortfall was the 0.6 frames the clock
// dropped when the page was held up for 0.9 s — 438 samples the card was not
// given in 54.8 s of play, which the cushion of 280 ms covered.
check('The verdict on the samples never contradicts the line over it', () => {
  const { state } = fakeDebugRun();
  const debug = new DebugLog();
  const audio = new AudioOutput();
  audio.ctx = { sampleRate: 48000, state: 'running' };
  debug.ticks = 3251;
  debug.frames = 2744;
  debug.playMs = 54797;
  debug.lostStop = 0.6;
  debug.held(900);
  for (let i = 0; i < 300; i++) debug.rafMs.push(17);
  audio.stats.pumps = 2525;
  audio.stats.primes = 75;
  const samples = { count: Math.round(48000 * 54.797) - 438 };
  const text = buildReport({ ...state, debug, audio, samples });
  eq(text.includes('the card asks for 48000/s · short 8/s'), true, 'the line reads the shortfall');
  eq(text.includes('the machine makes 47992 samples/s where the card asks 48000: 8 short a second'),
    true, 'the verdict names it');
  eq(text.includes('which the cushion of 280 ms covers'), true, 'and the cushion that covers it');
  eq(text.includes('the machine makes the 48000 samples/s the card asks for'), false,
    'and never says the card is given all it asks for');
});

check('The live line over the picture reads the last second', () => {
  const { state } = fakeDebugRun();
  const text = buildHud(state);
  eq(text.includes('ticks/s'), true, 'the ticks of the last second');
  eq(text.includes('frames/s'), true, 'the frames the machine ran');
  eq(text.includes('samples/s'), true, 'the samples the machine made');
  eq(text.includes('queue 0 ms'), true, 'the queue at this moment');
  eq(text.includes('card up'), true, 'the card running');
  eq(buildHud({ ...state, paused: true }), 'paused', 'a paused machine says so');
});

// A second of the history holds what was done in it: the turn that opens one is
// counted in its frames and in its samples alike, and a timer's turn runs frames
// of the machine but is no animation frame, so it is counted in the frames of
// the second and not in the ticks beside them.
check('A second of the history counts its own frames and ticks', () => {
  const debug = new DebugLog();
  // A frame a turn, and 958 samples made with it: one frame of a 48K at 48 kHz.
  debug.record(1000, 1, 1, 0, true, false, false, false, 0);
  debug.second(958, 0, true);
  debug.record(1020, 1, 1, 0, true, false, false, false, 0);
  debug.second(1916, 0, true);
  // The timer standing in for a late animation frame: it runs a frame of the
  // machine, which is counted with the frames and not with the ticks.
  debug.record(1040, 1, 1, 0, true, false, false, true, 0);
  debug.second(2874, 0, true);
  const b = debug.sec;
  eq(b.ticks, 2, 'the animation frames of the second');
  eq(b.frames, 3, 'the frames the machine ran');
  eq(b.samples, 2874, 'the samples the frames made');
});

// A second of the history is divided by the time its turns ran in: the turn
// that opens one ran its frames and made its samples in the gap before it, so
// that gap is counted in the second's own time. Left out, that gap's frames
// were counted in the second and its time was not, and every rate read two per
// cent over — 51.0 frames/s and 48,885 samples/s where the machine ran the
// fifty and made the 48,000 samples the card asks for.
check('A second of the history divides by the time its turns ran in', () => {
  const debug = new DebugLog();
  for (let i = 0; i < 260; i++) {
    const now = 1000 + i * 20;
    debug.record(now, 1, 1, 0, true, false, false, false, 0);
    debug.second((i + 1) * 958, 0, true);
  }
  eq(debug.secs.length > 2, true, 'seconds of the history: ' + debug.secs.length);
  // The first second opens on the first turn, which waited for no gap: every
  // one after it is fifty frames of a frame each, 958 samples a frame.
  for (const b of debug.secs.slice(1)) {
    eq(Math.round(b.frames * 1000 / b.span), 50, 'frames a second');
    eq(Math.round(b.samples * 1000 / b.span), 47900, 'samples a second');
  }
});

// A second that ran across a stop — a pause, a boot or the page held up — is no
// second of play: what it had counted is dropped with the stop, and the turns
// after it start a second of their own. Stretched over the stop, the second
// reads a handful of ticks a second, which is a machine that stutters when it
// was the page that was stopped.
check('A second that ran across a stop is dropped with it', () => {
  const debug = new DebugLog();
  debug.record(1000, 1, 1, 0, true, false, false, false, 0);
  debug.second(958, 0, true);
  debug.record(1020, 1, 1, 0, true, false, false, false, 0);
  debug.second(1916, 0, true);
  debug.idle();
  debug.record(3020, 1, 1, 0, true, false, false, false, 0);
  debug.second(2874, 0, true);
  eq(debug.sec.span, 0, 'the second starts again after the stop');
  eq(debug.sec.frames, 1, 'and counts the frames run after it');
  eq(debug.secs.length, 0, 'and nothing is pushed across the stop');
});

// --- report ---------------------------------------------------------------
// The same checks are taken by the page and by the emulator's own menu: what is
// reported is one text, and the page also paints it when it is there.
export function selfTestReport() {
  const passed = results.filter((r) => r.pass).length;
  const total = results.length;
  const lines = [];
  lines.push('ZX Spectrum emulator self test');
  lines.push(passed + ' of ' + total + ' checks passed');
  lines.push('');
  for (const r of results) {
    lines.push((r.pass ? 'PASS  ' : 'FAIL  ') + r.name + (r.pass ? '' : '  — ' + r.detail));
  }
  window.__selftest = { passed, total, results };
  return lines.join('\n');
}

// The page shows the report itself; the emulator's menu has no such element and
// asks for the same text with a tap.
setTimeout(() => {
  const pre = document.getElementById('out');
  if (!pre) return;
  try {
    const text = selfTestReport();
    pre.textContent = text;
    pre.className = results.every((r) => r.pass) ? 'ok' : 'bad';
  } catch (err) {
    pre.textContent = 'The self test did not run: ' + (err && err.message ? err.message : err);
    pre.className = 'bad';
  }
}, 0);
