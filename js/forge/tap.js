// Writes a Spectrum .tap tape image: a BASIC loader followed by the game code.

// The keyword tokens, at the codes the character set gives them: 0xc7 is "<=",
// which would turn the loader into a line 10 BASIC will not run.
const BASIC_TOKENS = { CLEAR: 0xfd, LOAD: 0xef, CODE: 0xaf, RANDOMIZE: 0xf9, USR: 0xc0 };

export function makeTap({ code, org, name = 'GAME', autoStart = 10 }) {
  const basic = makeBasicLoader(org);
  const blocks = [];
  blocks.push(tapHeader(0x00, 'loader', basic.length, autoStart, basic.length));
  blocks.push(tapData(basic));
  // A code header's second parameter is 32768, as the ROM's own SAVE writes it;
  // the address the block loads at is the first one.
  blocks.push(tapHeader(0x03, name, code.length, org, 0x8000));
  blocks.push(tapData(code));
  return concat(blocks);
}

/** `10 CLEAR 32767: LOAD "" CODE : RANDOMIZE USR <org>` in its tokenised form. */
export function makeBasicLoader(org) {
  const body = [];
  const pushText = (text) => { for (const ch of text) body.push(ch.charCodeAt(0)); };
  // A number is its digits and then the hidden form the ROM's own editor keeps
  // beside them: 0x0e, two zero bytes, the value low byte first, then zero. The
  // digits alone are not a value to the ROM that runs the line — it reads the
  // bytes after them instead, and line 10 is then "Nonsense in BASIC, 10:1".
  const pushNumber = (value) => {
    pushText(' ' + value);
    body.push(0x0e, 0x00, 0x00, value & 0xff, (value >> 8) & 0xff, 0x00);
  };
  body.push(BASIC_TOKENS.CLEAR);
  pushNumber(32767);
  body.push(0x3a);                 // :
  body.push(BASIC_TOKENS.LOAD);
  body.push(0x22, 0x22);           // ""
  body.push(BASIC_TOKENS.CODE);
  body.push(0x3a);                 // :
  body.push(BASIC_TOKENS.RANDOMIZE);
  body.push(BASIC_TOKENS.USR);
  pushNumber(org);

  const lineNumber = 10;
  const length = body.length + 1;  // + the 0x0d terminator
  // A line is its number and its length, two bytes each, the low byte first,
  // and then the tokens it holds, ending on the 0x0d. A number stored high byte
  // first is read as 2560 where the ROM looks for line 10: the header's
  // auto-start line is not in the program, so the game is not run by LOAD, and
  // the report's bytes at PROG read as a line the game was never written as.
  const program = [
    lineNumber & 0xff, (lineNumber >> 8) & 0xff,
    length & 0xff, (length >> 8) & 0xff,
    ...body,
    0x0d,
  ];
  return Uint8Array.from(program);
}

function tapHeader(type, name, length, param1, param2) {
  const body = new Uint8Array(17);
  body[0] = type;
  const cleanName = String(name || 'game').toUpperCase().replace(/[^A-Z0-9 ]/g, ' ').slice(0, 10).padEnd(10, ' ');
  for (let i = 0; i < 10; i++) body[1 + i] = cleanName.charCodeAt(i);
  body[11] = length & 0xff;
  body[12] = (length >> 8) & 0xff;
  body[13] = param1 & 0xff;
  body[14] = (param1 >> 8) & 0xff;
  body[15] = param2 & 0xff;
  body[16] = (param2 >> 8) & 0xff;
  return blockWithFlag(0x00, body);
}

function tapData(data) {
  return blockWithFlag(0xff, data);
}

function blockWithFlag(flag, payload) {
  const body = new Uint8Array(payload.length + 2);
  body[0] = flag;
  body.set(payload, 1);
  let checksum = flag;
  for (const byte of payload) checksum ^= byte;
  body[body.length - 1] = checksum & 0xff;
  const block = new Uint8Array(body.length + 2);
  block[0] = body.length & 0xff;
  block[1] = (body.length >> 8) & 0xff;
  block.set(body, 2);
  return block;
}

function concat(chunks) {
  const total = chunks.reduce((n, c) => n + c.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const chunk of chunks) { out.set(chunk, offset); offset += chunk.length; }
  return out;
}
