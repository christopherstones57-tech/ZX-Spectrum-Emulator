// The Spectrum keyboard: an 8 x 5 matrix read through port 0xFE.
//
//   port   bit0   bit1   bit2   bit3   bit4
//   0xFEFE CAPS   Z      X      C      V
//   0xFDFE A      S      D      F      G
//   0xFBFE Q      W      E      R      T
//   0xF7FE 1      2      3      4      5
//   0xEFFE 0      9      8      7      6
//   0xDFFE P      O      I      U      Y
//   0xBFFE ENTER  L      K      J      H
//   0x7FFE SPACE  SYMBOL M      N      B

export const KEYS = [
  { id: 'caps', main: 'CAPS', sym: 'SHIFT', row: 0, bit: 0, mod: true, wide: 1.6 },
  { id: 'z', main: 'Z', sym: ':', row: 0, bit: 1 },
  { id: 'x', main: 'X', sym: '\u00a3', row: 0, bit: 2 },
  { id: 'c', main: 'C', sym: '?', row: 0, bit: 3 },
  { id: 'v', main: 'V', sym: '/', row: 0, bit: 4 },

  { id: 'a', main: 'A', sym: '~', row: 1, bit: 0 },
  { id: 's', main: 'S', sym: '|', row: 1, bit: 1 },
  { id: 'd', main: 'D', sym: '\\', row: 1, bit: 2 },
  { id: 'f', main: 'F', sym: '{', row: 1, bit: 3 },
  { id: 'g', main: 'G', sym: '}', row: 1, bit: 4 },

  { id: 'q', main: 'Q', sym: '<=', row: 2, bit: 0 },
  { id: 'w', main: 'W', sym: '<>', row: 2, bit: 1 },
  { id: 'e', main: 'E', sym: '>=', row: 2, bit: 2 },
  { id: 'r', main: 'R', sym: '<', row: 2, bit: 3 },
  { id: 't', main: 'T', sym: '>', row: 2, bit: 4 },

  { id: '1', main: '1', sym: '!', row: 3, bit: 0 },
  { id: '2', main: '2', sym: '@', row: 3, bit: 1 },
  { id: '3', main: '3', sym: '#', row: 3, bit: 2 },
  { id: '4', main: '4', sym: '$', row: 3, bit: 3 },
  { id: '5', main: '5', sym: '%', row: 3, bit: 4 },

  { id: '0', main: '0', sym: '_', row: 4, bit: 0 },
  { id: '9', main: '9', sym: ')', row: 4, bit: 1 },
  { id: '8', main: '8', sym: '(', row: 4, bit: 2 },
  { id: '7', main: '7', sym: "'", row: 4, bit: 3 },
  { id: '6', main: '6', sym: '&', row: 4, bit: 4 },

  { id: 'p', main: 'P', sym: '"', row: 5, bit: 0 },
  { id: 'o', main: 'O', sym: ';', row: 5, bit: 1 },
  { id: 'i', main: 'I', sym: '', row: 5, bit: 2 },
  { id: 'u', main: 'U', sym: ']', row: 5, bit: 3 },
  { id: 'y', main: 'Y', sym: '[', row: 5, bit: 4 },

  { id: 'enter', main: 'ENTER', sym: '', row: 6, bit: 0, wide: 1.6 },
  { id: 'l', main: 'L', sym: '=', row: 6, bit: 1 },
  { id: 'k', main: 'K', sym: '+', row: 6, bit: 2 },
  { id: 'j', main: 'J', sym: '-', row: 6, bit: 3 },
  { id: 'h', main: 'H', sym: '^', row: 6, bit: 4 },

  { id: 'space', main: 'SPACE', sym: '', row: 7, bit: 0, wide: 1.8 },
  { id: 'sym', main: 'SYM', sym: 'SHIFT', row: 7, bit: 1, mod: true, wide: 1.6 },
  { id: 'm', main: 'M', sym: '.', row: 7, bit: 2 },
  { id: 'n', main: 'N', sym: ',', row: 7, bit: 3 },
  { id: 'b', main: 'B', sym: '*', row: 7, bit: 4 }
];

export const KEY_BY_ID = {};
for (const k of KEYS) KEY_BY_ID[k.id] = k;

// Layout rows for the on-screen keyboard, as on the real machine.
export const KEYBOARD_ROWS = [
  ['1', '2', '3', '4', '5', '6', '7', '8', '9', '0'],
  ['q', 'w', 'e', 'r', 't', 'y', 'u', 'i', 'o', 'p'],
  ['a', 's', 'd', 'f', 'g', 'h', 'j', 'k', 'l', 'enter'],
  ['caps', 'z', 'x', 'c', 'v', 'b', 'n', 'm', 'sym', 'space']
];

// Physical keyboard -> Spectrum key.
const PC_MAP = {
  KeyA: 'a', KeyB: 'b', KeyC: 'c', KeyD: 'd', KeyE: 'e', KeyF: 'f', KeyG: 'g',
  KeyH: 'h', KeyI: 'i', KeyJ: 'j', KeyK: 'k', KeyL: 'l', KeyM: 'm', KeyN: 'n',
  KeyO: 'o', KeyP: 'p', KeyQ: 'q', KeyR: 'r', KeyS: 's', KeyT: 't', KeyU: 'u',
  KeyV: 'v', KeyW: 'w', KeyX: 'x', KeyY: 'y', KeyZ: 'z',
  Digit1: '1', Digit2: '2', Digit3: '3', Digit4: '4', Digit5: '5',
  Digit6: '6', Digit7: '7', Digit8: '8', Digit9: '9', Digit0: '0',
  Enter: 'enter', NumpadEnter: 'enter',
  Space: 'space',
  ShiftLeft: 'caps', ShiftRight: 'caps',
  AltLeft: 'sym', AltRight: 'sym', ControlLeft: 'sym', ControlRight: 'sym'
};

// The Spectrum key a key of the phone's own keyboard is, if it is one, so the
// caller can count the frames it has been down for — the key it presses and the
// key it lets go of are the same one.
export function physicalKey(code) {
  return PC_MAP[code] || '';
}

export class SpectrumKeyboard {
  constructor(machine) {
    this.machine = machine;
    this.down = new Set();      // physically held key ids
    this.sticky = new Set();    // latched modifiers, let go of by the next key
    this.locked = new Set();    // SHIFT LOCK: held until it is let go of again
    this.extra = new Set();     // joystick-driven keys
    this.onChange = null;
    this.matrixRow();
  }

  matrixRow() {
    const rows = this.machine.keys;
    rows.fill(0);
    const apply = (id) => {
      const k = KEY_BY_ID[id];
      if (k) rows[k.row] |= (1 << k.bit);
    };
    for (const id of this.locked) apply(id);
    for (const id of this.sticky) apply(id);
    for (const id of this.extra) apply(id);
    for (const id of this.down) apply(id);
  }

  press(id) {
    const k = KEY_BY_ID[id];
    if (!k) return;
    if (k.mod) {
      if (this.sticky.has(id)) this.sticky.delete(id);
      else this.sticky.add(id);
    } else {
      this.down.add(id);
    }
    this.matrixRow();
    if (this.onChange) this.onChange();
  }

  // SHIFT LOCK holds a modifier down until it is let go of again: every key
  // typed in between is the shifted one, where a latched modifier is spent by
  // the first key that is let go of.
  toggleLock(id) {
    const k = KEY_BY_ID[id];
    if (!k || !k.mod) return false;
    if (this.locked.has(id)) {
      this.locked.delete(id);
    } else {
      this.locked.add(id);
      this.sticky.delete(id);
    }
    this.matrixRow();
    if (this.onChange) this.onChange();
    return this.locked.has(id);
  }

  release(id) {
    const k = KEY_BY_ID[id];
    if (!k) return;
    if (k.mod) {
      // A latched modifier stays until the next ordinary key is released.
      return;
    }
    this.down.delete(id);
    if (this.sticky.size) this.sticky.clear();
    this.matrixRow();
    if (this.onChange) this.onChange();
  }

  // One-shot press for injected key sequences: hold for a few frames.
  pulse(id) {
    this.down.add(id);
    this.matrixRow();
    return id;
  }

  clear() {
    this.down.clear();
    this.sticky.clear();
    this.locked.clear();
    this.extra.clear();
    this.matrixRow();
    if (this.onChange) this.onChange();
  }

  physicalDown(code) {
    const id = PC_MAP[code];
    if (!id) return false;
    this.down.add(id);
    this.matrixRow();
    return true;
  }

  physicalUp(code) {
    const id = PC_MAP[code];
    if (!id) return false;
    // A physical modifier is held, not latched.
    this.down.delete(id);
    this.sticky.delete(id);
    this.matrixRow();
    return true;
  }
}

// The key sequence that asks the machine to load from tape, without the ENTER
// that runs it: the caller checks that the editor has taken the command first.
// The editor that is running decides it, not the machine: 48 BASIC — a 48K's,
// and the one a 128 boots into from its menu — takes its own keywords, so J is
// LOAD and SYMBOL SHIFT + P is a quote, while the 128's editor inserts the
// letters as typed. At the 128's menu nothing is typed at all: the bar that is
// picked there is the load itself.
export function loadSequence(editor128) {
  if (editor128) {
    return [['l'], ['o'], ['a'], ['d'], ['space'], ['sym', 'p'], ['sym', 'p']];
  }
  return [['j'], ['sym', 'p'], ['sym', 'p']];
}
