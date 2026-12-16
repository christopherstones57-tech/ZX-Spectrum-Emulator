// Builds the Z80 engine source and the game data for the exported .tap.
// The engine is a 48K program (no paging), so it runs on 48K machines and on
// every 128K machine and emulator in 48K mode.
import { buildGameData, TUNE_SLICE } from './engine-data.js';

export function buildEngine(project, options = {}) {
  const report = { errors: [], warnings: [], notes: [] };
  const data = buildGameData(project, report, keyToSpectrum, options);
  // A 128 build keeps its stack in the page of the code, since the window at
  // C000 is paged from one bank to another and the stack must never move; and
  // it pages those banks in, where a 48K build has none to page and must not
  // write the port at all, since a 128 in 48 mode would page it out from under
  // the game's own memory.
  //
  // The port is written with bit 4 set, so 48 BASIC stays in the machine: the
  // game is a 48K program, and the frame counter it waits on is that ROM's own
  // interrupt that ticks it. The 128's editor ROM is the one a bare bank number
  // pages in, and its interrupt reads the editor's own data through the window
  // at C000 instead — which the game has paged out, so a game that waited on it
  // stopped on its first frame, with no hero and no tune.
  const paging = options.banked
    ? '  ld a,b\n  or 0x10\n  ld bc,0x7ffd\n  out (c),a'
    : '  nop';
  let workCount = 0;
  const source = ENGINE.replace('@@DATA@@', data.asm)
    .replace('@@PICTURES@@', data.pictures ? '\n' + data.pictures : '')
    .replace('@@STACK@@', String(options.banked ? 48896 : 65280))
    .replace('@@PAGE@@', paging)
    // A slice of the speaker's loop is the one the wait plays, and its steps are
    // spent back to back: the wait plays it until the frame's own interrupt comes,
    // so the tune fills the time the game's own work leaves and a note's half
    // period is the steps it was written with (js/engine-data.js).
    .replace('@@SLICE@@', String(TUNE_SLICE))
    // The work's own steps are taken off the note's half period where they are
    // spent, counted in place: a call to a routine to count them was the call
    // and its return of every note's time as well — two steps a call, and a
    // hundred and ninety of them in a frame, which was a sixth of a frame
    // spent on the counting rather than the game. The steps of the check are
    // taken off the claim it is given, so the claim is the work between two
    // checks and no more.
    .replace(/  ld a,(\d+)\n  call SNDWORK/g, (m, n) => work(Number(n)));
  return { source, report, data };

  /** The work's steps counted off the note's half period, in place. */
  function work(steps) {
    const id = ++workCount;
    // The check's own steps are taken off the claim: the work the claim is for
    // is the game's own between two checks, and a row of a sprite's pixels is
    // a step over the claim it was written with, since the inline check costs
    // less than the call it stands in for.
    const claim = Math.max(1, steps - (steps === 17 ? 2 : 1));
    return [
      '  exx',
      '  ld de,' + claim,
      '  or a',
      '  sbc hl,de',
      '  jr c,SWK' + id + 'O',
      '  jr z,SWK' + id + 'Z',
      '  exx',
      '  jr SWK' + id + 'D',
      'SWK' + id + 'O:',
      '  call SND_OVER',
      '  jr SWK' + id + 'B',
      'SWK' + id + 'Z:',
      '  call SND_ZERO',
      'SWK' + id + 'B:',
      '  exx',
      'SWK' + id + 'D:',
    ].join('\n');
  }
}



/* The Spectrum's keyboard matrix: eight half-rows, each with the high byte of the
   port that has its address line LOW, and the five keys that sit in it, bit 0
   first. A key read on the wrong half-row is a key the game never sees — a table
   one row out makes an exported game take no input at all — so the table a key
   code is looked up in is built from this one, in the order the machine has it. */
const KEY_ROWS = [
  [0xfe, ['ShiftLeft', 'KeyZ', 'KeyX', 'KeyC', 'KeyV']],
  [0xfd, ['KeyA', 'KeyS', 'KeyD', 'KeyF', 'KeyG']],
  [0xfb, ['KeyQ', 'KeyW', 'KeyE', 'KeyR', 'KeyT']],
  [0xf7, ['Digit1', 'Digit2', 'Digit3', 'Digit4', 'Digit5']],
  [0xef, ['Digit0', 'Digit9', 'Digit8', 'Digit7', 'Digit6']],
  [0xdf, ['KeyP', 'KeyO', 'KeyI', 'KeyU', 'KeyY']],
  [0xbf, ['Enter', 'KeyL', 'KeyK', 'KeyJ', 'KeyH']],
  [0x7f, ['Space', 'ShiftRight', 'KeyM', 'KeyN', 'KeyB']],
];

const KEY_MAP = {};
KEY_ROWS.forEach(([row, keys]) => {
  keys.forEach((code, bit) => { KEY_MAP[code] = [row, 1 << bit]; });
});
// The two keys that share SYMBOL SHIFT's half-row: M and N stand for the full
// stop and the comma on the machine's own keyboard.
KEY_MAP.Comma = [0x7f, 0x08];
KEY_MAP.Period = [0x7f, 0x04];

export function keyToSpectrum(code) {
  const key = KEY_MAP[code];
  if (!key) return { row: 0x7f, mask: 0x01, label: 'SPACE' };
  return { row: key[0], mask: key[1] };
}

/* ------------------------------------------------------------- the engine */

const ENGINE = String.raw`
  org 32768

SCREEN   equ 16384
ATTRS    equ 22528
FRAMES   equ 23672
NSLOTS   equ 9
SLOTLEN  equ 18
STACKTOP equ @@STACK@@
; The work of the game is most of a frame, so the tune is not played in one
; stretch after it: the speaker is driven through the game's own work as well
; as while the next frame is waited for, and the steps of the work are taken
; off each note's half period as they are spent. A slice is a hundred and
; twenty-eight steps of the loop in SNDCORE, and its steps are spent back to
; back, so a note's half period is the steps it was written with and the tune
; keeps its pitch whatever the level costs. Played only while the next frame
; was waited for, the game's work was a silence in every step: ten
; milliseconds of tone and nine of silence, fifty times a second, which is a
; note chopped into little pieces rather than one note. Played in the level's
; own work instead, a slice spent its steps at once and the work between two
; slices was no tune at all, so every half period was that slice and the
; tune was heard an octave or more above the notes that were written.

start:
  di
  ld sp,STACKTOP
  ; The speaker's own clock is kept in the alternate registers: HL' is the
  ; steps of the note's half period still to play, and C' says whether the tune
  ; or an effect owns the speaker at all. The engine's own code never touches
  ; the alternate set, and the ROM's interrupt routine saves only the main
  ; registers, so the clock survives every call and every interrupt.
  exx
  ld hl,0xffff
  ld de,0
  ld c,0
  exx
  ; A 128 build reads its levels from one of the 128's banks, paged into the
  ; window at C000; a 48K has no such port, so this is nothing at all to it.
  ld b,6
  call PAGEBANK
  xor a
  ld (SPKV),a
  ld (WON),a
  ld (SCORE),a
  ld (CARRY),a      ; the hero starts with empty hands
  ld a,(STARTROOM)
  call LOADROOM
  call DRAWROOM
  ; The game opens on its title, over the room it starts in, and waits there
  ; for the action button, and the game begins then rather than under the
  ; title. The tune is played on the title as well: started only from that
  ; press, a game left on its title was a silent machine — the report read no
  ; beeper flip in seventy seconds — and it starts again from its first note
  ; when the game begins. The band the title is written on is cleared to the
  ; room again as it ends, so the sprites are drawn over the room and never
  ; over the band. The interrupt is let in before the title, since the frame
  ; it waits on is the ROM's own.
  ei
  call TUNESTART
  call TITLE
  ld a,(LIVESSTART)
  ld (LIVES),a
  ld ix,SLOTS
  ld de,SLOTBUF
  ld b,NSLOTS
INITSLOTS:
  ld (ix+6),0
  ld (ix+10),e
  ld (ix+11),d
  ld a,e
  add a,48
  ld e,a
  jr nc,INIT1
  inc d
INIT1:
  push de
  ld de,SLOTLEN
  add ix,de
  pop de
  djnz INITSLOTS
  call SPAWN
  call PLACESTART
  ; The level was drawn with the sprites over it a moment ago, so the first
  ; step has nothing to rub out. The picture kept under a sprite is the picture
  ; the last drawing found there, and a sprite no drawing has found yet is kept
  ; over the empty picture: the first step rubbed the sprites out over the level
  ; around them, and the dark box it left was the picture kept under every one
  ; of them for the rest of the game.
  ld a,1
  ld (NORE),a
  call TUNESTART
MAIN:
  ; The frame this step belongs to is the one the counter reads now: the step
  ; does its own work inside it, and waits for the next one at its end. Waiting
  ; first and working after the wait put the work after the frame it was counted
  ; in, so every step cost a frame and the work on top of it — a step of nearly
  ; two frames, which is a game played at half the speed it is written for.
  ld hl,(FRAMES)
  ld (LASTF),hl
  ; The picture is settled at the top of the frame, before the level's own work:
  ; every sprite is rubbed out where the last step drew it, and put back at once
  ; at the place this step gives it, in the first T-states of the frame. Rubbed
  ; out at the top of the frame and drawn again after the level's own work, the
  ; sprites were drawn around the middle of the picture, and the line the drawing
  ; had reached moved with the work of every step. The work is counted in place
  ; and the rows of a sprite are stepped where they are drawn, so the drawing
  ; and the level's own work leave the wait the rest of the frame, and the frame
  ; is never run past its own T-states.
  call RESTORE
  call ANIMALL       ; the pictures this step draws, and the walk along them
  ld b,4
  call PAGEBANK      ; the pictures' own bank is in the window for the drawing
  call DRAWALL
  call HUDBAR        ; and the panel over the top row of the picture
  ld b,6
  call PAGEBANK      ; the level's own cells are back in the window
  call TUNESTEP
  call SFXTICK
  call FLASH
  ; The panel and the tune's own ticks are the speaker's own time too.
  ld a,23
  call SNDWORK
  call READKEYS
  ld a,(WON)
  or a
  jr z,MAIN_PLAY
  call WINTICK
  jr MAIN2
MAIN_PLAY:
  ld a,(DYING)
  or a
  jr z,MP_LIVE
  ; The hero is playing its death animation: nothing else moves until it ends.
  dec a
  ld (DYING),a
  jr nz,MAIN2
  call RESPAWN
  jr MAIN2
MP_LIVE:
  call MOVE
  call ENEMIES
  call COLLIDE
  call EXITS
MAIN2:
  call WAITFRAME     ; the rest of the frame the step was counted in, and the tune
  jr MAIN

; Page one of the 128's banks into the window at C000, the bank in B: six holds
; the levels' cells and four the pictures, so the engine reads either of them
; there. A 48K machine has no such port, so this is nothing at all to it, and
; its own game keeps the memory it started with.
PAGEBANK:
@@PAGE@@
  ret

; Wait for the frame this step was counted in to end: its work is done, so what
; is left of the frame is the speaker's own time, and the tune and an effect are
; played in it.
WAITFRAME:
  ; The speaker is driven until the frame's own interrupt comes, so the tune
  ; fills the whole of the time the game's work leaves: its steps are spent back
  ; to back, a step is twenty-six T-states of the frame, and a note's half period
  ; is the steps it was written with. Played for a fixed count of slices instead,
  ; the tune was spent in a quarter of the frame and the rest of it was silence:
  ; every note was heard in a burst of a few milliseconds fifty times a second,
  ; at the rate of the burst rather than the note's own, which is a buzz. A step
  ; that has run past its frame plays nothing at all, so a game too heavy for a
  ; frame is not made heavier by the tune.
WF_PLAY:
  ld hl,(FRAMES)
  ld de,(LASTF)
  ld a,h
  cp d
  jr nz,WF_DONE
  ld a,l
  cp e
  jr nz,WF_DONE      ; the frame is already over: no more is played
  call SNDPLAY
  jr WF_PLAY
WF_DONE:
  ld (LASTF),hl
  ret

; ---------------------------------------------------------------- the speaker

; The tune and the effects are the same bit of port 0xFE. A step is the
; twenty-six T-states of the loop in SNDCORE, SND_REM keeps the steps still to
; play of the note's half period, and SNDCORE spends the steps it is handed out
; of it, toggling the speaker when the half period has run out.
;
; The speaker is played in slices of a hundred and twenty-eight steps while the
; next frame is waited for, and the steps of a slice are spent back to back, so a
; note's half period is the steps it was written with and the note keeps its
; pitch. Played in slices of the game's own work instead, a slice spent its steps
; at once and the work between two slices played nothing at all, so a note's half
; period was that slice and not the note's own steps: a level of more sprites and
; more solid cells played the tune sharper and sharper, and the pitch the tune
; was written with was never the one that was heard. The wait keeps the speaker
; going until the frame is over, so the tune is heard through the time the game
; leaves rather than in a burst of a few milliseconds.

; A is the most steps to spend. Clobbers af, bc, de and hl.
;
; The slice is spent whether a toggle falls in it or not: the steps left of the
; half period are counted down, the speaker is toggled where they run out, and
; what is left of the slice is spent after it. Returned at the toggle instead,
; a slice spent only a note's own steps and one toggle — so a note shorter than
; a slice was heard in one toggle a slice, whatever it was written with, and
; every note above a slice's own pitch was heard at that pitch: a note two
; octaves above another was heard at the lower one's, and the tune was a bugle
; call of a single note.
;
; The loop that plays the speaker is the note's own clock as well, and not only
; the steps it spends: from one toggle to the next it costs four hundred and
; forty-two T-states of SNC_LOOP, SNC_HALF and SNC_TOGGLE, and the slice
; the wait takes costs two hundred and sixty more of its own. Left in the half
; period, that time was spent on the note as well as the steps it was written
; with, so every half period was longer than the one written and every note was
; heard flat — a quarter of the way to the note below at the top of the range,
; which is a tune played a tone or more under the one that was written. The
; loop's own time is taken off the half period as it is spent, so a note is
; heard at its pitch wherever it sits in the range.
SNC_TOGGLE_OVHD equ 17          ; the loop between two toggles, in steps
SNC_SLICE_OVHD equ 18           ; a slice of the wait's own time, in steps
; The speaker toggled inside the game's work is accounted for here by the
; work's own steps: the toggle's own instructions — the speaker driven and the
; next half period loaded — are the next half period's time, and the overshoot
; a half period that ran out inside the work costs is carried into it too. A
; step is the twenty-six T-states of SNC_SPEND.
SW_TOGGLE_OVHD equ 6
SNDCORE:
  ld (SND_SL),a          ; the steps this slice may spend
SNC_LOOP:
  ld a,(SND_SL)
  or a
  ret z                  ; the slice is spent
  ld a,(SND_ON)
  or a
  jr nz,SNC_HALF
  ld a,(SND_SFX)
  or a
  ret z                  ; no tune and no effect: nothing to play
SNC_HALF:
  ld hl,(SND_REM)
  ld a,h
  or a
  jr nz,SNC_CAP          ; more steps left here than a byte holds: the slice ends first
  ld a,l
  or l
  jr z,SNC_TOGGLE_GO     ; the half period is up: toggle, and the slice goes on
  ld b,a                  ; the steps the half period still has
  ld a,(SND_SL)
  cp b
  jr c,SNC_CAP            ; the slice ends inside the half period
  ; What is left of the half period fits in this slice: spend it, toggle, and
  ; spend the rest of the slice as well, so a note of fewer steps than a slice
  ; is heard in the toggles its own steps are, and not one a slice.
  ld c,b
  ld b,0                  ; bc = the steps to spend
  ld hl,0
  ld (SND_REM),hl
  ld a,(SND_SL)
  sub c
  ld (SND_SL),a
  call SNC_SPEND
  jr SNC_TOGGLE_GO
SNC_CAP:
  ; The slice ends first: spend what is left of it, and take it off the half
  ; period, with the slice's own overhead as well, so the note is not left flat.
  ld a,(SND_SL)
  ld c,a
  ld b,0
  xor a
  ld (SND_SL),a
  ld hl,(SND_REM)
  or a
  sbc hl,bc               ; the rest of the half period waits for the next slice
  ld de,SNC_SLICE_OVHD    ; and the wait and the cap are the note's own time too
  or a
  sbc hl,de
  jr nc,SNC_KEPT          ; a half period shorter than the slice is over: toggle
  ld hl,0
SNC_KEPT:
  ld (SND_REM),hl
  jr SNC_SPEND
SNC_TOGGLE_GO:
  call SNC_TOGGLE
  jr SNC_LOOP
SNC_SPEND:
  dec bc
  ld a,b
  or c
  jr nz,SNC_SPEND
  ret
SNC_TOGGLE:
  ; Toggle the speaker, and start the next half period with the toggle's own
  ; time taken off it, so the note keeps its pitch. The speaker is driven
  ; here rather than in a routine of its own: a call and its return were two
  ; steps of every toggle.
  ld a,(SPKV)
  xor 16
  ld (SPKV),a
  out (254),a
  ld hl,(SND_DELAY)
  ; The loop that has just played the speaker is the next note's time too: its
  ; steps are taken off the half period that is set here, so the note is heard
  ; at the pitch it was written with.
  ld de,SNC_TOGGLE_OVHD
  or a
  sbc hl,de
  jr nc,SNC_LEN
  ld hl,0
SNC_LEN:
  ld a,h
  or l
  jr nz,SNC_SET
  ld hl,1                  ; a note of no length still toggles the speaker
SNC_SET:
  ld (SND_REM),hl
  ret

; A slice of the speaker, played while the next frame is waited for: the tune is
; played there, and an effect that owns the speaker plays in its place. The
; picture is already settled and the level's own work is already done, so nothing
; the slice spends is taken from either. An effect is swept in the same slice,
; and its delay is changed a step a frame. Clobbers af, bc and hl.
SNDPLAY:
  ld a,(SND_ON)
  or a
  jr nz,SNP_PLAY
  ld a,(SND_SFX)      ; no tune: an effect is played in the slice instead
  or a
  ret z
SNP_PLAY:
  ; The tune's own clock is kept in HL' while the game plays, since the
  ; alternate registers are the only ones the engine's work never writes:
  ; it is handed to SNDCORE in SND_REM for this slice, and taken back after.
  exx
  ld (SND_REM),hl
  exx
  ld a,@@SLICE@@
  call SNDCORE
  exx
  ld hl,(SND_REM)
  exx
  ret

; ---------------------------------------------------- the speaker while the game works

; The game's own work is the note's own time too: every step of the speaker
; spent in the work is taken off the half period where it is spent, so a note
; stays at its pitch while the speaker is driven through the work as well as
; while the next frame is waited for. HL' is the half period still to play and
; C' says whether the speaker is owned at all. When the speaker is not owned,
; HL' is 0xFFFF: the steps run it down and SO_OFF puts it back, so a step
; while the speaker is quiet pays nothing for the check.
;
; The work is counted in place, not by a call: the call and its return were
; two steps of every note's time, and the work is now counted with the steps
; of its own check (js/buildEngine writes the check out at each place it is
; counted from). Two routines are called where a half period runs out: one for
; a half period that ran out exactly at the check, and one for one that ran
; out inside the work before it. Both run in the alternate set, with HL' the
; half period grown short, and both put the next half period in HL' and C' as
; it was: they clobber af, de and hl.
;
; The half period has run out inside the work: HL' is the overshoot past it,
; negative, which the next half period inherits.
SND_OVER:
  ld a,c
  or a
  jr z,SO_OFF
  ld a,(SPKV)
  xor 16
  ld (SPKV),a
  out (254),a
  ld de,(SND_DELAY)
  add hl,de
  ld de,SW_TOGGLE_OVHD
  or a
  sbc hl,de
  ret nc
SO_ONE:
  ld hl,1
  ret
SO_OFF:
  ld hl,0xffff
  ret

; The half period has run out exactly at the check.
SND_ZERO:
  ld a,c
  or a
  jr z,SO_OFF
  ld a,(SPKV)
  xor 16
  ld (SPKV),a
  out (254),a
  ld hl,(SND_DELAY)
  ld de,SW_TOGGLE_OVHD
  or a
  sbc hl,de
  ret nc
  jr SO_ONE

; A is a border colour 0-7; the speaker bit of SPKV is kept intact.
SETBORD:
  ld b,a
  ld a,(SPKV)
  and 16
  or b
  ld (SPKV),a
  out (254),a
  ret

; A is the effect to start: 0 pick up, 1 hit, 2 goal, 3 room change.
PLAYSFX:
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl       ; five bytes an effect: start delay, step, frames
  ld e,a
  ld d,0
  add hl,de
  ld de,SNDFX
  add hl,de
  ld a,(hl)
  inc hl
  ld e,a
  ld a,(hl)
  inc hl
  ld d,a
  ld (SND_SFD),de
  ld a,(hl)
  inc hl
  ld e,a
  ld a,(hl)
  inc hl
  ld d,a
  ld (SND_STEP),de
  ld a,(hl)
  or a
  jr nz,PX_PLAY
  ; This effect has no length, so the tune is left alone: the speaker is
  ; owned only when the tune still is.
  ld a,(SND_ON)
  exx
  ld c,a
  or a
  jr nz,PX_NOLEN_ON
  ld hl,0xffff
PX_NOLEN_ON:
  exx
  ret
PX_PLAY:
  ld (SND_FR),a
  ld hl,(SND_DELAY)
  ld (SND_SAVE),hl
  ; The effect starts on its own half period: the steps the tune had still to
  ; play of its own belong to the note it stopped, and the effect left to play
  ; them was heard in one step of the tune and then at its own pitch.
  ld hl,(SND_SFD)
  ld (SND_DELAY),hl
  ld a,1
  ld (SND_SFX),a
  exx
  ld hl,0
  ld c,1
  exx
  ret

SFXTICK:
  ld a,(SND_SFX)
  or a
  ret z
  ld hl,(SND_SFD)
  ld de,(SND_STEP)
  add hl,de
  ld (SND_SFD),hl
  ld (SND_DELAY),hl
  ld a,(SND_FR)
  dec a
  ld (SND_FR),a
  ret nz
  xor a
  ld (SND_SFX),a
  ld hl,(SND_SAVE)
  ld (SND_DELAY),hl
  ; The tune comes back on its own half period, not on what the effect had left
  ; of it: the effect's last steps are its own, and a tune left to play them was
  ; heard flat for its first note (see PLAYSFX).
  ld a,(SND_ON)
  exx
  ld c,a
  or a
  jr nz,SFX_ON
  ld hl,0xffff
  jr SFX_DONE
SFX_ON:
  ld hl,0
SFX_DONE:
  exx
  ret

TUNESTEP:
  ld a,(SND_ON)
  or a
  ret z
  ld a,(SND_SFX)
  or a
  ret nz          ; an effect owns the speaker, so the tune waits
  ld hl,(SND_FRAMES)
  dec hl
  ld (SND_FRAMES),hl
  ld a,h
  or l
  ret nz
  call TUNE_LOAD
  ret

TUNESTART:
  ld a,(TUNE_ON)
  ld (SND_ON),a
  or a
  jr nz,TS_GO
  exx
  ld hl,0xffff
  ld c,0
  exx
  ret
TS_GO:
  exx
  ld hl,0
  ld c,1
  exx
  ld hl,TUNEDATA
  ld (SND_PTR),hl
  ld a,(TUNELEN)
  ld (SND_LEFT),a
  ld a,1
  ld (SND_FRAMES),a
  ld (SND_FRAMES+1),a
  ; The first note starts here, in this frame, and TUNESTEP of the same frame
  ; takes a frame off it as well: the note is given the frame it was loaded in,
  ; so it lasts its own frames and not one fewer.
  call TUNE_LOAD
  ld hl,(SND_FRAMES)
  inc hl
  ld (SND_FRAMES),hl
  ret

TUNE_LOAD:
  ld a,(SND_LEFT)
  or a
  jr nz,TL_READ
  ld a,(TUNE_LOOP)
  or a
  jr z,TL_STOP
  ld hl,TUNEDATA
  ld (SND_PTR),hl
  ld a,(TUNELEN)
  ld (SND_LEFT),a
  or a
  jr z,TL_STOP
TL_READ:
  ld hl,(SND_PTR)
  ld e,(hl)
  inc hl
  ld d,(hl)
  inc hl
  ld (SND_DELAY),de
  ld d,0
  ld e,(hl)
  inc hl
  ld (SND_FRAMES),de
  ld (SND_PTR),hl
  ld a,(SND_LEFT)
  dec a
  ld (SND_LEFT),a
  ld a,(SND_DELAY)
  or a
  jr nz,TL_OK
  ld a,1
  ld (SND_DELAY),a
TL_OK:
  ; The note is given its own half period from the moment it is loaded: what
  ; was left of the last one is not carried into this one. A note of a frame
  ; was otherwise heard from the last one's steps until its first toggle, and
  ; the short notes of the tune were pulled out of pitch by it.
  ld hl,(SND_DELAY)
  exx
  ld hl,(SND_DELAY)
  exx
  ret
TL_STOP:
  xor a
  ld (SND_ON),a
  ; A tune that has run to its end is no sound of its own any more: the
  ; speaker is left alone until another tune or an effect takes it.
  exx
  ld hl,0xffff
  ld c,0
  exx
  ret

; ------------------------------------------------------- flash and end of game

; A is a colour: light the border up for a moment, then let it fade.
SETFLASH:
  ld (FLASHC),a
  ld a,24
  ld (FLASHT),a
  ret

FLASH:
  ld a,(FLASHT)
  or a
  ret z
  dec a
  ld (FLASHT),a
  or a
  jr nz,FL_LIT
  xor a
  jp SETBORD
FL_LIT:
  ld a,(FLASHC)
  jp SETBORD

; After a goal the border pulses, then the game starts again.
WINTICK:
  ld a,(WINT)
  or a
  jr nz,WT_RUN
  ld a,100
  ld (WINT),a
WT_RUN:
  ld a,(WINT)
  dec a
  ld (WINT),a
  and 7
  jr nz,WT_END
  ld a,(WINT)
  and 8
  jr z,WT_RED
  ld a,6
  jr WT_SET
WT_RED:
  ld a,2
WT_SET:
  call SETBORD
WT_END:
  ld a,(WINT)
  or a
  ret nz
  jp STARTAGAIN

STARTAGAIN:
  xor a
  ld (WON),a
  ld (SCORE),a
  xor a
  call SETBORD
  jp NEWGAME

; An exit placed in the room: the hero standing in it goes to the room it leads
; to, and stands at that room's start, as an edge does. A room keeps four of them,
; so a level can be left by more than one way. Each room's exits are sixteen
; bytes: how many, then four of where each one is and the room it leads to.
EXITS:
  ld a,(ROOMNO)
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl            ; a room's exits take sixteen bytes
  ld de,ROOMEXIT
  add hl,de
  ld a,(hl)
  inc hl
  ld (EXITP),hl
  ld (EXITN),a
EX_LOOP:
  ld a,(EXITN)
  or a
  ret z
  dec a
  ld (EXITN),a
  ld hl,(EXITP)
  ld a,(hl)
  ld b,a               ; where this exit is
  inc hl
  ld a,(hl)
  ld c,a
  inc hl
  ld a,(hl)
  ld e,a               ; and the room it leads to
  inc hl
  ld (EXITP),hl
  ; The hero's own sixteen pixels and the exit's overlap when neither starts
  ; past the other's last pixel.
  ld a,(SLOTS)
  add a,15
  cp b
  jr c,EX_NEXT
  ld a,b
  add a,15
  ld d,a
  ld a,(SLOTS)
  cp d
  jr nc,EX_NEXT
  ld a,(SLOTS+1)
  add a,15
  cp c
  jr c,EX_NEXT
  ld a,c
  add a,15
  ld d,a
  ld a,(SLOTS+1)
  cp d
  jr nc,EX_NEXT
  ; The room change effect owns the speaker and the registers both: PLAYSFX
  ; leaves its own numbers in D and E, so the room this exit leads to is kept
  ; over it. Read back after the effect, that room was whichever one its last
  ; number named, and the hero walked out of the level into a room that was not
  ; the one the exit was placed for.
  ld a,3
  push de
  call PLAYSFX         ; the room change effect, which leaves D and E its own
  pop de
  ld a,e
  call LOADROOM
  call DRAWROOM
  call SPAWN
  call PLACESTART
  ld a,1
  ld (NORE),a
  ret
EX_NEXT:
  jr EX_LOOP

; Load the starting level with a full set of lives.
NEWGAME:
  ld a,(LIVESSTART)
  ld (LIVES),a
  xor a
  ld (SND_SFX),a
  ld (SCORE),a
  ld (CARRY),a      ; the keys are left behind with the level
  ld a,(STARTROOM)
  call LOADROOM
  call DRAWROOM
  call SPAWN
  call PLACESTART
  ld a,1
  ld (NORE),a
  jp TUNESTART

READKEYS:
  xor a
  ld (KEYBITS),a
  ld a,1
  ld (KEYVAL),a
  ld a,5
  ld (KEYCOUNT),a
  ld hl,KEYDEFS
  ; The keyboard's own scan is the speaker's own time too.
  ld a,7
  call SNDWORK
RK_LOOP:
  ld a,(hl)
  ld b,a
  inc hl
  ld c,254
  in a,(c)
  ld d,(hl)
  inc hl
  and d
  jr nz,RK_NEXT
  ld a,(KEYBITS)
  ld e,a
  ld a,(KEYVAL)
  or e
  ld (KEYBITS),a
RK_NEXT:
  ld a,(KEYVAL)
  add a,a
  ld (KEYVAL),a
  ld a,(KEYCOUNT)
  dec a
  ld (KEYCOUNT),a
  ld a,9
  call SNDWORK
  ld a,(KEYCOUNT)
  or a
  jr nz,RK_LOOP
  ld a,(USEKEMP)
  or a
  ret z
  ld a,31
  in a,(31)
  and 31           ; a Kempston's five buttons read 1 while they are held
  cp 31            ; no Kempston interface: the port reads back all ones
  ret z            ; so the keys alone drive the game
  ld b,a
  ld a,(KEMPMASK) ; up and down can be removed from the game's controls
  and b
  ret z
  ld b,a
  xor a
  ld c,0
  and a
  bit 0,b
  jr z,K1
  or 2
K1:
  bit 1,b
  jr z,K2
  or 1
K2:
  bit 2,b
  jr z,K3
  or 8
K3:
  bit 3,b
  jr z,K4
  or 4
K4:
  bit 4,b
  jr z,K5
  or 16
K5:
  ld c,a
  ld a,(KEYBITS)
  or c
  ld (KEYBITS),a
  ret

; ---------------------------------------------------------------- rooms

LOADROOM:
  ld (ROOMNO),a
  ld l,a
  ld h,0
  ld e,l
  ld d,h
  add hl,hl
  add hl,de
  ld h,l
  ld l,0
  ld de,ROOMCELLS
  add hl,de
  ld (ROOMBASE),hl
  ld a,(ROOMNO)
  ld l,a
  ld h,0
  add hl,hl
  ld de,ROOMSTART
  add hl,de
  ld a,(hl)
  ld (STARTX),a
  inc hl
  ld a,(hl)
  ld (STARTY),a
  ; The level's own top row is drawn from its blocks, over the panel: the panel
  ; is drawn again on this frame, and its numbers are read as the ones it shows.
  ld a,1
  ld (PANELC),a
  ret

DRAWROOM:
  ld hl,(ROOMBASE)
  ld (CELLPTR),hl
  ld hl,ATTRMAP
  ld (ATTRMPTR),hl
  xor a
  ld (ROWR),a
DR_ROW:
  xor a
  ld (COLR),a
DR_COL:
  ld a,(ROWR)
  add a,a
  add a,a
  add a,a
  ld b,a
  ld a,(COLR)
  ld e,a
  call GETADDR
  ld (SCRPTR),hl
  ld hl,(CELLPTR)
  ld a,(hl)
  inc hl
  ld (CELLPTR),hl
  or a
  jr z,DR_EMPTY
  dec a
  ld l,a
  ld h,0
  ld e,l
  ld d,h
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,de
  add hl,de
  ld de,TILEDATA
  add hl,de
  ld (TILEPTR),hl
  ld b,8
DR_PIX:
  ld hl,(TILEPTR)
  ld a,(hl)
  inc hl
  ld (TILEPTR),hl
  ld hl,(SCRPTR)
  ld (hl),a
  call NEXTROW
  ld (SCRPTR),hl
  djnz DR_PIX
  ld hl,(TILEPTR)
  ld a,(hl)
  jr DR_ATTR
DR_EMPTY:
  ld b,8
DR_BLANK:
  ld hl,(SCRPTR)
  ld (hl),0
  call NEXTROW
  ld (SCRPTR),hl
  djnz DR_BLANK
  xor a
DR_ATTR:
  ld (TMPA),a
  ld hl,(ATTRMPTR)
  ld (hl),a
  inc hl
  ld (ATTRMPTR),hl
  ld a,(ROWR)
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  ld a,(COLR)
  ld e,a
  ld d,0
  add hl,de
  ld de,ATTRS
  add hl,de
  ld a,(TMPA)
  ld (hl),a
  ld a,(COLR)
  inc a
  ld (COLR),a
  cp 32
  jp nz,DR_COL
  ld a,(ROWR)
  inc a
  ld (ROWR),a
  cp 24
  jp nz,DR_ROW
  ret

; The next pixel row of the picture, its address in HL: the pixel row within a
; cell row is H's low bits, and a cell row is 32 bytes of L. Eight pixel rows
; make a cell row and eight cell rows a third of the picture, so a row past the
; eighth cell row of a third is the next third's first: a sprite sixteen rows
; tall that straddles a third of the picture drew the rows past it into the
; third it started in, at the top of the picture, which is the smear a long
; fall left behind. The carry of L's own step is the cell row's, and it says
; the third is done.
NEXTROW:
  inc h
  ld a,h
  and 7
  ret nz              ; the next pixel row, in the same cell row
  ld a,h
  sub 8               ; the pixel row's own carry into the third is undone
  ld h,a
  ld a,l
  add a,32            ; the next cell row, and a carry when the third is done
  ld l,a
  ret nc
  ld a,h
  add a,8             ; the next third of the picture
  ld h,a
  ret

GETADDR:
  ld a,b
  and 192
  rrca
  rrca
  rrca
  or 64
  ld h,a
  ld a,b
  and 7
  or h
  ld h,a
  ld a,b
  and 56
  add a,a
  add a,a
  ld l,a
  ld a,e
  or l
  ld l,a
  ret

; ---------------------------------------------------------------- the panel

; The panel of the game, over the top row of the picture: the score, the lives
; and the colour of the key the hero carries, so all three are seen while playing.
; It is drawn only when one of the three has changed, or when a sprite has walked
; into its own row: drawing it again costs the frame a sixth of itself, and a
; frame that leaves it alone costs the game nothing. A panel drawn every frame
; left the game's own work more than a frame of the machine, so every step ran on
; into the next frame and the game played at half the fifty steps a second it is
; written for — the hero walked at half its speed, and the tune, played in the
; steps of the frame, was heard at half the pitch it was written with.
HUDBAR:
  ld a,(SCORE)
  ld hl,PANELS
  cp (hl)
  jr nz,HB_DRAW
  ld a,(LIVES)
  inc hl
  cp (hl)
  jr nz,HB_DRAW
  ld a,(CARRY)
  inc hl
  cp (hl)
  jr nz,HB_DRAW
  ld a,(PANELC)
  or a
  ret z              ; nothing on the panel changed, and nothing is over it
HB_DRAW:
  xor a
  ld (PANELC),a
  ld a,(SCORE)
  ld (PANELS),a
  ld a,(LIVES)
  ld (PANELS+1),a
  ld a,(CARRY)
  ld (PANELS+2),a
  ; The top row of the picture is cleared to paper, and its colours are set to
  ; bright white ink, which is what the panel's letters are drawn in. The row is
  ; eight scanlines of thirty-two cells, and the picture keeps a scanline's thirty
  ; two cells at a time, two hundred and fifty-six bytes apart: the clear is a
  ; scanline at a time, and the colours are the row's own thirty-two bytes, which
  ; the picture keeps in one run. Clearing 2048 bytes took eight rows with it,
  ; the level's own ceiling among them, so the room started a third of the way
  ; down and the top of the screen was missing; clearing 256 bytes took the first
  ; scanline of every row instead, so the row was left as the level's own ceiling
  ; with the letters over it, and the panel was never a bar of its own.
  ld hl,SCREEN
  ld b,8
HB_ROW:
  ld c,4
HB_FILL:
  ld (hl),0
  inc hl
  ld (hl),0
  inc hl
  ld (hl),0
  inc hl
  ld (hl),0
  inc hl
  ld (hl),0
  inc hl
  ld (hl),0
  inc hl
  ld (hl),0
  inc hl
  ld (hl),0
  inc hl
  ; The panel is cleared a quarter of a scanline at a time, and every part of
  ; it is taken off the note's half period, so the speaker keeps playing.
  ld a,9
  call SNDWORK
  dec c
  jr nz,HB_FILL
  ; The thirty-two bytes of one scanline are two hundred and fifty-six bytes
  ; from the next, so the row is left past the rest of its own.
  ld de,224
  add hl,de
  djnz HB_ROW
  ld hl,ATTRS
  ld c,4
HB_ATTR:
  ld (hl),0x47
  inc hl
  ld (hl),0x47
  inc hl
  ld (hl),0x47
  inc hl
  ld (hl),0x47
  inc hl
  ld (hl),0x47
  inc hl
  ld (hl),0x47
  inc hl
  ld (hl),0x47
  inc hl
  ld (hl),0x47
  inc hl
  ld a,9
  call SNDWORK
  dec c
  jr nz,HB_ATTR
  ; S and the score
  ld c,0
  ld b,0
  ld a,28          ; S, in the panel's own font
  call HUDCH
  ld a,(SCORE)
  ld c,8
  ld b,0
  call HUDNUM
  ; L and the lives
  ld c,80
  ld b,0
  ld a,21          ; L
  call HUDCH
  ld a,(LIVES)
  ld c,88
  ld b,0
  call HUDNUM
  ; K and the colour of the key in hand
  ld c,160
  ld b,0
  ld a,20          ; K
  call HUDCH
  ld a,(CARRY)
  ld l,a
  ld h,0
  ld de,KEYLETTER
  add hl,de
  ld a,(hl)
  ld c,168
  ld b,0
  call HUDCH
  ret

; The number in A at C across, at the top of the picture: three digits at most,
; and a leading nought is left out.
HUDNUM:
  ld (HUDV),a
  ld hl,DIVS
  ld (HUDDP),hl
  xor a
  ld (HUDZ),a
HN_PLACE:
  ld hl,(HUDDP)
  ld a,(hl)
  ld (HUDD),a
  inc hl
  ld (HUDDP),hl
  xor a
  ld (HUDN),a
HN_SUB:
  ld a,(HUDD)
  ld b,a
  ld a,(HUDV)
  cp b
  jr c,HN_SHOWN
  sub b
  ld (HUDV),a
  ld a,(HUDN)
  inc a
  ld (HUDN),a
  jr HN_SUB
HN_SHOWN:
  ld a,(HUDN)
  or a
  jr nz,HN_DRAW
  ld a,(HUDD)
  cp 1
  jr z,HN_DRAW       ; the ones are always drawn
  ld a,(HUDZ)
  or a
  jr nz,HN_DRAW      ; a digit has already been drawn
  jr HN_NEXT
HN_DRAW:
  ld a,1
  ld (HUDZ),a
  ld a,(HUDN)
  ld b,0
  call HUDCH
HN_NEXT:
  ld a,c
  add a,4
  ld c,a
  ld a,(HUDD)
  cp 1
  jr nz,HN_PLACE
  ret

; The character in A at C across and B down, from the panel's own font: eight
; lines of four pixels, the pixels in the four top bits of a byte. The four
; pixels of a line are one half of one byte of the picture — the top half where
; the letter starts a cell, the bottom half where it sits in the middle of one —
; so a line is a byte moved into its half and written over the picture, and a
; letter is eight of them, the eight lines of the cell C is in. A plot a pixel
; put the panel at a tenth of the frame for each of the letter's thirty-two
; pixels; a byte a line is four pixels for the room of one, and the letters
; are what the panel costs the frame — a twentieth of it, rather than the half
; it took when the game ran a step every second frame. C is left where it
; started. B is the row the letter is drawn in, and is the panel's own top row
; for everything the panel writes; the title writes on its own rows instead.
HUDCH:
  push bc
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl          ; a character is eight bytes
  ld de,FONT
  add hl,de
  push hl             ; the letter's own eight lines
  ld a,c
  rrca
  rrca
  rrca
  and 31
  ld e,a
  call GETADDR        ; hl = the byte of that cell's first line, on the row in B
  pop de              ; de = the letter's own lines
  ld a,c
  and 4
  jr nz,HC_LOW
  ; The letter starts a cell, so its pixels are the top half of the byte.
  ld b,8
HC_ROW:
  ld a,(de)
  inc de
  add a,a
  add a,a
  add a,a
  add a,a
  or (hl)
  ld (hl),a
  call NEXTROW        ; the line below, a scanline down the picture
  djnz HC_ROW
  pop bc
  ret
HC_LOW:
  ; The letter sits in the middle of a cell, so its pixels are the bottom half.
  ld b,8
HC_LOWROW:
  ld a,(de)
  inc de
  or (hl)
  ld (hl),a
  call NEXTROW
  djnz HC_LOWROW
  pop bc
  ret

; ---------------------------------------------------------------- the title

; The title the game opens on, as the playtest draws it over the room: the
; game's own name, and the press that starts it, on a black band across the
; middle of the picture. The band is the cell rows ten to twelve, and the room
; is drawn under it: the title ends with the room drawn again, so nothing of
; the band is left on the picture.
TITLE:
  ld b,10
  call CLEARROW
  ld b,11
  call CLEARROW
  ld b,12
  call CLEARROW
  ld hl,TITLETEXT
  ld b,80
  call TEXTROW        ; the game's own name, at the top of the band
  ld hl,PRESSTEXT
  ld b,96
  call TEXTROW        ; and the press that starts the game, under it
TI_WAIT:
  call READKEYS
  ld a,(HASFIRE)
  or a
  jr z,TI_ANY         ; this game has no action key: any of its keys starts it
  ld a,(KEYBITS)
  and 16              ; the action key, which starts the game
  jr nz,TI_GO
  jr TI_NEXT
TI_ANY:
  ld a,(KEYBITS)
  or a
  jr nz,TI_GO
TI_NEXT:
  call TUNESTEP       ; the tune's next note when this one has had its frames
  call WAITFRAME      ; a frame of the machine, with the keys read again each
  jr TI_WAIT
TI_GO:
  ; The press that starts the game is no jump of its own: the key is still
  ; down as the game begins, and KEYH says it was read down (see GRAVITY).
  ld a,1
  ld (KEYH),a
  jp DRAWROOM         ; the band cleared to the room the title was over

; One cell row of the picture cleared to paper, its colours bright white on
; black: B is the row, and the letters of the title are drawn on it. The row
; is eight scanlines of thirty-two cells, and its own thirty-two colours are
; set with them, as the panel does with the top row of the picture.
CLEARROW:
  push bc
  ld a,b
  add a,a
  add a,a
  add a,a
  ld b,a              ; the pixel row the cell row starts at
  xor a
  ld e,a              ; and its first cell
  call GETADDR        ; hl = the cell row's first scanline
  ld b,8
CR_LINE:
  push hl
  ld c,32             ; the thirty-two cells of a scanline
CR_BYTE:
  ld (hl),0
  inc hl
  dec c
  jr nz,CR_BYTE
  pop hl
  call NEXTROW        ; the scanline below it
  djnz CR_LINE
  pop bc
  ld l,b
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl           ; the row's own thirty-two colours
  ld de,ATTRS
  add hl,de
  ld b,32
  ld a,0x47           ; bright white ink on black paper
CR_ATTR:
  ld (hl),a
  inc hl
  djnz CR_ATTR
  ret

; A line of the title, centred across the picture: HL points at the count of
; its letters and the letters themselves, in the panel's own font, and B is the
; cell row it is drawn in. A letter is four pixels and one between, so the
; line takes five pixels for each of its letters and starts in the middle of
; what the picture leaves over.
TEXTROW:
  ld a,(hl)           ; the letters in the line
  inc hl
  ld (TITLEN),a
  push hl             ; where they start
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl           ; four pixels a letter
  ld d,h
  ld e,l
  ld a,(TITLEN)
  ld l,a
  ld h,0
  add hl,de           ; five pixels a letter, the one between them as well
  ex de,hl
  ld hl,256
  or a
  sbc hl,de           ; the room the line sits in
  srl h
  rr l                ; and half of the room, where the line starts
  ld a,l
  ld c,a
  pop hl              ; the letters
TR_NEXT:
  ld a,(TITLEN)
  or a
  ret z
  dec a
  ld (TITLEN),a
  ld a,(hl)           ; the letter
  inc hl
  push hl             ; the letter after it
  call HUDCH          ; the letter in A at C across, on the row in B
  pop hl
  ld a,c
  add a,5             ; the next letter, five pixels on
  ld c,a
  jr TR_NEXT

; ---------------------------------------------------------------- sprites

SPAWN:
  ld a,(ROOMNO)
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  ld e,l
  ld d,h
  ld a,(ROOMNO)
  ld l,a
  ld h,0
  add hl,de
  ld de,ROOMOBJ
  add hl,de
  ld a,(hl)
  inc hl
  ld (OBJPTR),hl
  cp NSLOTS
  jr c,SP_OK
  ld a,NSLOTS-1
SP_OK:
  ld (ENEMYN),a
  ld ix,SLOTS+SLOTLEN
  ld b,NSLOTS-1
SP_CLEAR:
  ld (ix+6),0
  ld de,SLOTLEN
  add ix,de
  djnz SP_CLEAR
  ld a,(ENEMYN)
  or a
  ret z
  ld (TMPN),a
  ld ix,SLOTS+SLOTLEN
SP_LOOP:
  ld hl,(OBJPTR)
  ld a,(hl)
  ld (ix+0),a
  ld (ix+12),a
  ld (ix+16),a
  inc hl
  ld a,(hl)
  ld (ix+1),a
  ld (ix+13),a
  ld (ix+17),a      ; a sprite that is not drawn yet is rubbed out where it
  inc hl            ; starts, as the first step rubs out nothing at all
  ld a,(hl)
  ld (ix+14),a
  inc hl
  ld a,(hl)
  ld (ix+2),a
  inc hl
  ld (OBJPTR),hl
  ld (ix+3),0
  ld (ix+4),0
  ld (ix+5),0
  ld (ix+6),1
  ld (ix+15),1
  ld de,SLOTLEN
  add ix,de
  ld a,(TMPN)
  dec a
  ld (TMPN),a
  jr nz,SP_LOOP
  ret

PLACESTART:
  ld ix,SLOTS
  ld a,(STARTX)
  ld (ix+0),a
  ld (ix+16),a       ; the hero is drawn where it starts
  ld a,(STARTY)
  ld (ix+1),a
  ld (ix+17),a
  ld (ix+3),0
  ld (ix+4),0
  ld (ix+5),0
  ld (ix+6),1
  xor a
  ld (JUMPV),a      ; the hero starts on its feet
  ld (JUMPUP),a     ; with no rise of a jump in it
  ld (AIRB),a       ; with nothing to fall through
  ld (DYING),a      ; and not dying
  ld (FACING),a     ; facing right
  ; The hero is seen from the first frame on: it stands still with its idle
  ; list, which may be empty, so it is given its right-hand walk picture to be
  ; drawn with until it moves, as the playtest draws it.
  ld a,(ix+2)
  call CHARADDR
  ld a,(hl)
  or a
  jr z,PS_SHOWN
  inc hl
  inc hl             ; past its speed, to the list's own pointer
  ld e,(hl)
  inc hl
  ld d,(hl)
  ld (ix+8),e
  ld (ix+9),d
  xor a
  ld (ix+3),a        ; the first picture of the list
PS_SHOWN:
  ret

; Put the hero back at the start of the room, after a life or a death.
RESPAWN:
  ld a,(ROOMNO)
  call LOADROOM
  call DRAWROOM
  call SPAWN
  call PLACESTART
  ld a,1
  ld (NORE),a
  ret

RESETALL:
  ld ix,SLOTS
  ld a,NSLOTS
  ld (SLOTCNT),a
  ret

; Erase every live sprite: its pixels from the screen and its colours from the
; attributes, so the room shows through where it was and the next frame's move
; draws it again. The sprites go in the order they were drawn, the last one
; first: a sprite was drawn over the room under the sprites before it, so its own
; colours and pixels cover theirs, and rubbing it out before them puts a colour
; and a pixel back that the one beneath no longer has. Rubbed out in the drawing
; order instead, the sprite drawn last put back the sprite beneath it where the
; two had crossed, and a copy of the one on top stayed behind: it was left there
; by every frame the two overlapped, and followed them across the picture.
RESTORE:
  ld a,(NORE)
  or a
  jr z,RS_GO
  xor a
  ld (NORE),a
  ret
RS_GO:
  ld ix,SLOTS+(NSLOTS-1)*SLOTLEN
  ld a,NSLOTS
  ld (SLOTCNT),a
  ; The setup before the first slot is the speaker's own time too.
  ld a,6
  call SNDWORK
RS_LOOP:
  ld a,(ix+6)
  and 1
  jr z,RS_NEXT
  ; The sprite is rubbed out where it was drawn, not where it has walked to:
  ; a step draws it before the hero and the enemies move, so their own x and y
  ; are a step ahead of the picture — and a sprite rubbed out where it is now
  ; was left on the picture where it was drawn, which a fall of four pixels a
  ; frame shows at the edge of the sprite's own block: a trail behind it that
  ; walked 2 pixels a frame hid under the sprite itself. So the x and y it was
  ; last drawn with are kept, and the block it covered is put back there.
  ld a,(ix+17)
  ld b,a
  ld a,(ix+16)
  ld c,a
  call ATTRBACK     ; the room's own colours over the block it covered
  ld a,(ix+16)
  rrca
  rrca
  rrca
  and 31
  ld e,a
  ld b,(ix+17)
  call GETADDR
  ld e,(ix+10)
  ld d,(ix+11)
  ld b,16
  ; The setup of the sixteen rows is the speaker's own time too.
  ld a,12
  call SNDWORK
RS_ROW:
  ld a,(de)
  ld (hl),a
  inc de
  inc hl
  ld a,(de)
  ld (hl),a
  inc de
  inc hl
  ld a,(de)
  ld (hl),a
  inc de
  dec hl
  dec hl
  ; The next pixel row of the picture, in HL, as DRAWSLOT steps it (see
  ; NEXTROW): written out here rather than called, so a row is two steps of
  ; the note's time itself and not its own call and return.
  inc h
  ld a,h
  and 7
  jr nz,RS_NROW
  ld a,h
  sub 8
  ld h,a
  ld a,l
  add a,32
  ld l,a
  jr nc,RS_NROW
  ld a,h
  add a,8
  ld h,a
RS_NROW:
  ; The sprite's own block is rubbed out a row at a time, and every row of
  ; it is taken off the note's half period, so the speaker keeps playing.
  ld a,9
  call SNDWORK
  djnz RS_ROW
RS_NEXT:
  ld de,-SLOTLEN
  add ix,de
  ld a,(SLOTCNT)
  dec a
  ld (SLOTCNT),a
  ld a,8
  call SNDWORK
  ld a,(SLOTCNT)
  or a
  jp nz,RS_LOOP
  ret

ANIMALL:
  ld ix,SLOTS
  ld a,NSLOTS
  ld (SLOTCNT),a
  ld a,7
  call SNDWORK
AN_LOOP:
  ld a,(ix+6)
  and 1
  jr z,AN_NEXT
  call ANIMSPRITE
AN_NEXT:
  ld de,SLOTLEN
  add ix,de
  ld a,(SLOTCNT)
  dec a
  ld (SLOTCNT),a
  ld a,8
  call SNDWORK
  ld a,(SLOTCNT)
  or a
  jr nz,AN_LOOP
  ret

ANIMSPRITE:
  ld a,(ix+2)
  call CHARADDR
  ld a,(ix+5)
  add a,a
  add a,a         ; four bytes per direction
  ld e,a
  ld d,0
  add hl,de
  ld a,(hl)
  or a
  jr z,AS_NONE
  ld c,a
  inc hl
  ld a,(hl)
  ld b,a
  inc hl
  ld e,(hl)
  inc hl
  ld d,(hl)
  ld a,(ix+4)
  inc a
  cp b
  jr c,AS_KEEP
  xor a
  ld (ix+4),a
  ld a,(ix+3)
  inc a
  cp c
  jr c,AS_SET
  xor a
AS_SET:
  ld (ix+3),a
  jr AS_PICK
AS_KEEP:
  ld (ix+4),a
AS_PICK:
  ld a,(ix+3)
  ld l,a
  ld h,0
  add hl,de
  ld a,(hl)
  ld (ix+7),a
  ld l,a
  ld h,0
  add hl,hl
  ld de,SPRTAB
  add hl,de
  ld e,(hl)
  inc hl
  ld d,(hl)
  ld (ix+8),e
  ld (ix+9),d
  ; The sprite's own walk is the speaker's own time too.
  ld a,26
  call SNDWORK
  ret
AS_NONE:
  ld a,15
  call SNDWORK
  ret

CHARADDR:
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl        ; hl = the character number times eight
  push hl
  add hl,hl        ; hl = the character number times sixteen
  pop de
  add hl,de        ; six entries of four bytes: twenty-four a character
  ld de,CHARTAB
  add hl,de
  ret

DRAWALL:
  ld a,NSLOTS
  ld (SLOTCNT),a
  ld hl,SLOTS
  ld (SLOTP),hl
  ; The slots are read through IX and never through IY. The 48 BASIC ROM's
  ; interrupt routine at 0038 saves AF, HL, BC and DE and nothing else, and it
  ; reaches the system variables through IY: it reads the mode and the flags at
  ; (IY+7) and (IY+1) and it sets bit 5 of the flags at (IY+1), every frame.
  ; A game that pointed IY at a slot while interrupts were on had that slot's
  ; own y written by the interrupt — 32 pixels a frame, until the hero was
  ; nowhere to be seen — and had the byte at IY+64 written as well. The engine
  ; left its slots alone in the playtest, which has no ROM to write through
  ; IY, and in the exported game the hero was not there.
DA_LOOP:
  ld a,(SLOTP)
  ld (PTCH1+2),a
  ld a,(SLOTP+1)
  ld (PTCH1+3),a
PTCH1:
  ld ix,0
  ld a,(ix+6)
  and 1
  jr z,DA_NEXT
  ; A sprite whose sixteen rows reach the panel's own row is drawn over it, and
  ; the panel is drawn again on this frame, over the sprite.
  ld a,(ix+1)
  cp 8
  jr nc,DA_DRAW
  ld a,1
  ld (PANELC),a
DA_DRAW:
  call DRAWSLOT
DA_NEXT:
  ld hl,(SLOTP)
  ld de,SLOTLEN
  add hl,de
  ld (SLOTP),hl
  ld a,(SLOTCNT)
  dec a
  ld (SLOTCNT),a
  ld a,11
  call SNDWORK
  ld a,(SLOTCNT)
  or a
  jr nz,DA_LOOP
  ret

DRAWSLOT:
  ld l,(ix+8)
  ld h,(ix+9)
  ld a,h
  or l            ; a character with no pictures at all has no sprite to draw
  ret z
  ld a,(ix+7)
  ld (TMPBLK),a           ; the block the sprite is drawn from, for its paper
  ld l,a
  ld h,0
  ld de,SPRATTR
  add hl,de
  ld a,(hl)
  ld (TMPATTR),a
  ld a,(ix+0)
  and 7                   ; the pixel its x leaves it off by, of the eight
  ld l,a
  ld h,0
  add hl,hl
  ld de,COPYOFF
  add hl,de
  ld e,(hl)
  inc hl
  ld d,(hl)
  ld l,(ix+8)
  ld h,(ix+9)
  add hl,de
  ld (SPRPTR),hl
  ld a,(ix+1)
  ld (TMPY),a             ; the slot's y, kept while the rows are drawn
  ld (ix+17),a            ; and kept as the y it is drawn with, so the step
  ld b,a                  ; after rubs it out here and not where it walked to
  ld a,(ix+0)
  ld (TMPX),a             ; and its x
  ld (ix+16),a            ; kept as the x it is drawn with
  rrca
  rrca
  rrca
  and 31
  ld e,a
  call GETADDR
  ld e,(ix+10)
  ld d,(ix+11)
  ld a,(SPRPTR)
  ld (PTCH2+2),a
  ld a,(SPRPTR+1)
  ld (PTCH2+3),a
PTCH2:
  ld ix,0
  ld c,16
  ; The setup of the sprite's own rows is the speaker's own time too.
  ld a,34
  call SNDWORK
DS_ROW:
  ld a,(hl)
  ld (de),a
  inc de
  inc hl
  ld a,(hl)
  ld (de),a
  inc de
  inc hl
  ld a,(hl)
  ld (de),a
  inc de
  dec hl
  dec hl
  ld a,(ix+0)            ; the sprite's own pixels: the mask it is drawn
  ld b,a                 ; through is those same bytes turned over, so b keeps
  cpl                    ; them for the ink that goes on after the clear
  and (hl)               ; what the picture keeps of its own, where the sprite
  or b                   ; leaves it alone, and the sprite's ink over that
  ld (hl),a
  inc hl
  ld a,(ix+1)
  ld b,a
  cpl
  and (hl)
  or b
  ld (hl),a
  inc hl
  ld a,(ix+2)
  ld b,a
  cpl
  and (hl)
  or b
  ld (hl),a
  dec hl
  dec hl
  inc ix
  inc ix
  inc ix
  ; The next pixel row of the picture, in HL: the pixel row within a cell row
  ; is H's low bits and a cell row is 32 bytes of L, so the row within the
  ; cell row is the next one up, and a row past the eighth cell row of a third
  ; is the next third's first. NEXTROW is written out here rather than called:
  ; a call and its return were two steps of every row of every sprite.
  inc h
  ld a,h
  and 7
  jr nz,DS_NROW
  ld a,h
  sub 8
  ld h,a
  ld a,l
  add a,32
  ld l,a
  jr nc,DS_NROW
  ld a,h
  add a,8
  ld h,a
DS_NROW:
  ; The sprite is drawn a row at a time, and every row of it is taken off
  ; the note's half period, so the speaker keeps playing.
  ld a,17
  call SNDWORK
  dec c
  jr nz,DS_ROW
DS_ATTR:
  ; A keeps the sprite's own colours for ATTRSPRITE, so the slot's y and x are
  ; taken through the stack, where they were read from the slot through IY.
  ld a,(TMPATTR)
  push af
  ld a,(TMPY)
  ld b,a
  ld a,(TMPX)
  ld c,a
  pop af
  call ATTRSPRITE
  ret

; The colours a sprite puts on the picture, drawn as the playtest draws them:
; the block of three cells by three that its 16 by 16 pixels can reach, only
; the cells of it that hold a pixel of the sprite, and of those only the ink —
; the paper of a cell, and unless the sprite is bright its brightness, are the
; room's own. So the block a hero stands in keeps the floor under its feet as
; the floor is, and only where the hero itself is drawn does a cell take a
; sprite's ink. A is the sprite's attribute, B the slot's y and C its x, as the
; drawing of its pixels was given them, and SPRPTR is pointed at this shifted
; copy of it.
ATTRSPRITE:
  ld (TMPATTR),a
  ; The paper this frame is drawn in, for a cell whose own paper is its ink.
  ld a,(TMPBLK)
  ld l,a
  ld h,0
  ld de,SPRPAPER
  add hl,de
  ld a,(hl)
  ld (TMPA),a
  ld a,b
  ld (TMPY),a           ; the slot's y
  ld a,c
  ld (TMPX),a           ; and its x
  ; The three by three starts out saying that no cell holds a pixel.
  ld hl,CELLFLAG
  ld (hl),0
  ld de,CELLFLAG+1
  ld bc,8
  ldir
  ; Read the sprite's own pixels — three bytes a line, sixteen lines — and mark
  ; the cells each line reaches: its three bytes are the block's three columns,
  ; and the line falls in one of the block's three rows.
  ld hl,(SPRPTR)        ; this copy's own pixels, which its mask is made from
  ld ix,CELLFLAG        ; the marked cells of the block's first row
  ld a,(TMPY)
  and 7
  ld e,a
  ld a,8
  sub e                 ; the lines the block's first row of cells holds
  ld (TMPC0),a
  ld b,16               ; the sprite's own sixteen lines
  ; The setup of the colours is the speaker's own time too.
  ld a,23
  call SNDWORK
AS_LINE:
  ld a,(hl)
  or (ix+0)
  ld (ix+0),a
  inc hl
  ld a,(hl)
  or (ix+1)
  ld (ix+1),a
  inc hl
  ld a,(hl)
  or (ix+2)
  ld (ix+2),a
  inc hl
  ld a,(TMPC0)
  dec a
  ld (TMPC0),a
  jr nz,AS_MORE
  ld a,8
  ld (TMPC0),a
  inc ix
  inc ix
  inc ix                ; on to the marked cells of the block's next row
AS_MORE:
  ; The sprite's own lines are marked a line at a time, and every line is
  ; taken off the note's half period, so the speaker keeps playing.
  ld a,12
  call SNDWORK
  djnz AS_LINE
  ; Now the colours, over the cells that are marked and no others. The block is
  ; walked a row of three cells at a time, since the cells of a row are
  ; neighbours on the picture and in the room's own colours both, so one address
  ; does for all three of them: nine cells, each with its address worked out
  ; from scratch, were a third of the frame for a sprite's colours alone.
  ld a,(TMPY)
  rrca
  rrca
  rrca
  and 31
  ld (TMPR0),a          ; the row of cells the block starts on
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl              ; that row of attributes, times thirty two
  ld a,(TMPX)
  rrca
  rrca
  rrca
  and 31
  ld (TMPC0),a          ; and the column of cells it starts on
  ld e,a
  ld d,0
  add hl,de
  ld de,ATTRS
  add hl,de
  ld (TMPCELL),hl        ; where the block starts in the attributes
  ld de,ATTRMAP-ATTRS
  add hl,de
  ld (TMPRCELL),hl       ; and in the room's own colours
  ; The sprite's ink, and whether it lights a cell up: both stay in b and c,
  ; which nothing below touches, so a cell costs no more than its own colour.
  ld a,(TMPATTR)
  and 7
  ld b,a
  ld a,(TMPATTR)
  and 0x40
  ld c,a
  ; A sprite at the right or the bottom edge of the room reaches past the
  ; picture: the cells that are not on it are struck out, never written.
  ld a,(TMPC0)
  cp 30
  jr c,AS_ROWSN
  ld hl,CELLFLAG+2
  ld (hl),0
  ld hl,CELLFLAG+5
  ld (hl),0
  ld hl,CELLFLAG+8
  ld (hl),0              ; the block's last column is off the picture
  ld a,(TMPC0)
  cp 31
  jr c,AS_ROWSN
  ld hl,CELLFLAG+1
  ld (hl),0
  ld hl,CELLFLAG+4
  ld (hl),0
  ld hl,CELLFLAG+7
  ld (hl),0              ; and so is the one before it
AS_ROWSN:
  ld a,3
  ld (TMPR1),a           ; three rows of cells
  ld a,(TMPR0)
  cp 22
  jr c,AS_GO
  ld a,2
  ld (TMPR1),a           ; the block's last row is off the picture
  ld a,(TMPR0)
  cp 23
  jr c,AS_GO
  ld a,1
  ld (TMPR1),a           ; and so is the one before it
AS_GO:
  ld ix,CELLFLAG
AS_WROW:
  ld hl,(TMPCELL)
  ld de,(TMPRCELL)
  ld a,(ix+0)
  call AS_CELL
  inc hl
  inc de
  ld a,(ix+1)
  call AS_CELL
  inc hl
  inc de
  ld a,(ix+2)
  call AS_CELL
AS_WEND:
  inc ix
  inc ix
  inc ix                 ; on to the marked cells of the block's next row
  ld hl,(TMPCELL)
  ld de,32
  add hl,de
  ld (TMPCELL),hl        ; the row of attributes below, in both of them
  ld hl,(TMPRCELL)
  add hl,de
  ld (TMPRCELL),hl
  ld a,(TMPR1)
  dec a
  ld (TMPR1),a
  ld a,10
  call SNDWORK
  ld a,(TMPR1)
  or a
  jr nz,AS_WROW
  ret

; The colours one cell of the block takes: the room's own colour with the
; sprite's ink over it, or, where the room's paper there is that very same ink,
; the sprite's own paper instead — the two would be drawn as one colour, and
; the sprite would be nothing at all over a block of its own colour. A says
; whether the cell is marked at all; B is the sprite's ink, C its brightness
; and TMPA its own paper, HL the cell's place on the picture and DE the room's
; own colour there.
AS_CELL:
  or a
  jr z,AS_CELL_NONE
  ld a,(de)
  or c                   ; a bright sprite lights the cell, one that is not
  and 0x78               ; keeps the room's own paper and brightness
  ld (TMPCOLS),a
  and 0x38               ; the paper the room has in this cell
  rrca
  rrca
  rrca                   ; as a colour, nought to seven
  cp b                   ; the sprite's very own ink?
  ld a,(TMPCOLS)
  jr nz,AS_CELL_INK
  ld a,(TMPA)            ; the sprite's own paper, or it would be nothing
  or c
AS_CELL_INK:
  or b
  ld (hl),a
  ; The marked cell's own colours are the speaker's own time too: every cell
  ; the sprite has a pixel in is taken off the note's half period by the work
  ; of its own colour, so a tune is not heard sharp over a busy picture.
  ld a,14
  call SNDWORK
  ret
AS_CELL_NONE:
  ; A cell the sprite has no pixel in is only looked at, and the speaker is
  ; still the frame's own: it is taken off the half period by the few steps
  ; the cell really costs, not by the work a marked cell would.
  ld a,7
  call SNDWORK
  ret

; The room's own colours over the block of attributes a sprite has covered: B is
; the slot's y and C its x, as the drawing of its pixels and its colours was
; given them, and every cell is read from ATTRMAP, which DRAWROOM and a picked up
; block keep up to date. Copying all 768 bytes of it every frame cost a quarter
; of the frame; this puts back only the blocks the sprites wrote. The column it
; works in is its own, ABCOL: the sprites are rubbed out before the cell a pickup
; or a door was found in is blanked, and a column kept in TMPC was the last
; sprite's own, so the block was blanked in the wrong cell and the key stayed on
; the picture where it was picked up.
ATTRBACK:
  ld a,b
  rrca
  rrca
  rrca
  and 31
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl           ; hl = the block's row of attributes times thirty two
  ld a,c
  rrca
  rrca
  rrca
  and 31
  ld (ABCOL),a        ; the column, which says the cells left on the row
  ld e,a
  ld d,0
  add hl,de           ; hl = the block's first cell
  push hl
  ld bc,ATTRMAP
  add hl,bc           ; hl = that cell in the room's own attributes
  ex de,hl            ; de = the room's cell
  pop hl
  ld bc,ATTRS
  add hl,bc           ; hl = the same cell in the screen's attributes
  ld a,(ABCOL)
  ld c,a
  ld a,32
  sub c
  cp 3
  jr c,AB_SETCOLS
  ld a,3
AB_SETCOLS:
  ld (TMPCOLS),a
  ld a,3
  ld (TMPC1),a
  ; The block's colours are put back a row at a time: the setup of them is
  ; the speaker's own time too.
  ld a,20
  call SNDWORK
AB_ROW:
  ld a,h
  cp 0x5b
  ret nc              ; the block has run past the bottom of the attributes
  ld a,(TMPCOLS)
  ld b,a
AB_COL:
  ld a,(de)
  ld (hl),a
  inc hl
  inc de
  djnz AB_COL
  ; On to the next row of both: past the cells this row did not use.
  ld a,(TMPCOLS)
  ld c,a
  ld a,32
  sub c
  ld c,a
  ld b,0
  add hl,bc
  ex de,hl
  add hl,bc
  ex de,hl
  ld a,(TMPC1)
  dec a
  ld (TMPC1),a
  ld a,14
  call SNDWORK
  ld a,(TMPC1)
  or a
  jr nz,AB_ROW
  ret

; ---------------------------------------------------------------- movement

MOVE:
  ld a,(CHARSET)     ; the player's own walk speed, 1 to 4 pixels a frame
  ld (TMPV),a
  ld ix,SLOTS
  ld a,(KEYBITS)
  and 2
  jr z,MV_LEFT
  ld a,(ix+0)
  cp 240
  jr c,MVR_GO
  call RIGHTLINK
  jp MV_DONE
MVR_GO:
  ld b,a
  ld a,(TMPV)
  add a,b
  ld (TMPX),a
  ld b,(ix+1)
  ld c,a
  call SOLIDAT
  or a
  jp nz,MV_DONE
  ld a,(TMPX)
  ld (ix+0),a
  ld (ix+5),0       ; the hero faces right
  xor a
  ld (FACING),a     ; and the arc jump keeps it that way
  jp MV_DONE
MV_LEFT:
  ld a,(KEYBITS)
  and 1
  jr z,MV_UP
  ld a,(ix+0)
  ld b,a
  ld a,(TMPV)
  ld c,a
  ld a,b
  sub c
  jr c,MVL_EDGE     ; the step would leave the screen: stop at its edge
  ld (TMPX),a
  ld b,(ix+1)
  ld c,a
  call SOLIDAT
  or a
  jp nz,MV_DONE
  ld a,(TMPX)
  ld (ix+0),a
  ld (ix+5),1       ; the hero faces left
  ld a,1
  ld (FACING),a     ; and the arc jump keeps it that way
  jp MV_DONE
MVL_EDGE:
  ; The hero is at the left edge of the screen, or a step from it: it walks
  ; the rest of the way to the edge itself and takes the room's left link
  ; from there, and with no link it stands at the edge. A step of three or
  ; four pixels from a hero two or three pixels in left the byte at 255, and
  ; the hero was drawn at the right of the screen instead, where it was
  ; nowhere to be seen until it walked the other way again.
  xor a
  ld (ix+0),a
  ld (ix+5),1
  ld a,1
  ld (FACING),a
  call LEFTLINK
  jp MV_DONE
MV_UP:
  ld a,(KEYBITS)
  and 4
  jr z,MV_DOWN
  ld a,(ix+1)
  ld b,a
  ld a,(TMPV)
  ld c,a
  ld a,b
  sub c
  jr c,MVU_EDGE     ; the step would leave the screen: stop at its edge
  ld (TMPY),a
  ld b,a
  ld c,(ix+0)
  call SOLIDAT
  or a
  jp nz,MV_DONE
  ld a,(TMPY)
  ld (ix+1),a
  ld (ix+5),2
  jp MV_DONE
MVU_EDGE:
  ; The hero is at the top of the screen, or a step from it: it walks the
  ; rest of the way to the top itself and takes the room's up link from
  ; there, and with no link it stands at the top. A step of three or four
  ; pixels from a hero a pixel or two below the top left the byte at 254 or
  ; 255, below the screen, where the hero was drawn nowhere at all and came
  ; back only when it walked down again.
  xor a
  ld (ix+1),a
  ld (ix+5),2
  call UPLINK
  jp MV_DONE
MV_DOWN:
  ld a,(KEYBITS)
  and 8
  jp z,MV_DONE
  ld a,(ix+1)
  cp 176
  jr c,MVD_GO
  call DOWNLINK
  jp MV_DONE
MVD_GO:
  ld b,a
  ld a,(TMPV)
  add a,b
  ld (TMPY),a
  ld b,a
  ld c,(ix+0)
  call SOLIDAT
  or a
  jp nz,MV_DONE
  ld a,(TMPY)
  ld (ix+1),a
  ld (ix+5),3
MV_DONE:
  call GRAVITY
  ; Standing still on the ground: the hero's idle animation, entry four.
  ld a,(KEYBITS)
  and 15             ; any direction key held keeps the walking picture
  jr nz,MV_DIRED
  ld a,(AIRB)
  or a
  jr nz,MV_DIRED     ; in the air it keeps the picture it jumped with
  ld a,4
  ld (SLOTS+5),a
MV_DIRED:
  ret

; ---------------------------------------------------------------- jumping

; Gravity and the action key. The hero jumps only from the ground. A jump rises
; four pixels a frame, which is the most a fall is ever given, and the rise
; lasts the pixels the jump height was set with (JHEIGHT below): the hero goes
; up at the speed it comes down. The fall from the top of the rise is that same
; four, and a fall off a ledge is pulled down a pixel a frame faster, to the
; four as well. Four and not eight, since eight is half the hero's own height
; between one frame and the next, and a long drop read as frames of the fall
; being skipped. Whether the hero is off the ground is kept in AIRB, which is
; set by every step it takes in the air and cleared when it is stopped by
; something, so the arc below and the jump here both know it, and a jump is
; only ever taken with its feet on a block. JUMPUP is the pixels of the rise
; still to go. The action key jumps on a press of its own: KEYH says the key
; was down on the step before, so a key held down is one press and does not
; jump the hero again the moment it lands, a key let go clears it so the next
; press jumps, and the press that starts the game off its title is no jump.
GRAVITY:
  ld a,(JUMPSTR)
  or a
  ret z              ; this game has no jump
  ld a,(KEYBITS)
  and 16             ; the action key
  jr nz,GV_KEYDOWN
  xor a
  ld (KEYH),a
  jr GV_AIR
GV_KEYDOWN:
  ld a,(KEYH)
  or a
  jr nz,GV_AIR       ; the key is held from the press that came before
  ld a,1
  ld (KEYH),a
  ld a,(AIRB)
  or a
  jr nz,GV_AIR       ; already in the air
  call GV_GROUND
  jr z,GV_AIR        ; nothing under the feet
  ; The jump is taken before the arc, so the frame the hero leaves the ground
  ; is carried forward too, and an arc held down steps the same distance every
  ; frame. Drifting only once the hero was in the air already lost one frame
  ; of the arc at every bounce: the hero walked, jumped, and was stood still
  ; for a frame each time it came down and went up again.
  ld a,(JUMPSTR)
  ld hl,JHEIGHT
  ld e,a
  ld d,0
  add hl,de
  ld a,(hl)
  ld (JUMPUP),a      ; the pixels of the rise
  ld a,4
  ld (JUMPV),a       ; the speed it comes down at, once the rise is used up
  ld a,1
  ld (AIRB),a        ; off the ground from this frame
  call GV_DRIFT
  jr GV_RISE
GV_AIR:
  call GV_DRIFT      ; an arc keeps the hero going the way it faces
  ld a,(JUMPUP)
  or a
  jr z,GV_FALL       ; the rise is used up: falling
GV_RISE:
  ld a,(JUMPUP)
  cp 4
  jr c,GV_RISE_SOME
  ld a,4             ; a rise is no more than four pixels a frame
GV_RISE_SOME:
  ld b,a
  ld a,(JUMPUP)
  sub b
  ld (JUMPUP),a      ; the rest of the rise waits for the next frame
  ld a,b
  neg
  ld (TMPA),a        ; the pixels to go up this frame
  jr GV_STEP
GV_FALL:
  ld a,(JUMPV)
  cp 4
  jr nc,GV_FALL_SET
  inc a              ; a fall off a ledge: a pixel a frame faster, to four
  ld (JUMPV),a
GV_FALL_SET:
  ld (TMPA),a        ; the pixels to go down this frame
GV_STEP:
  ld a,1
  ld (AIRB),a        ; off the ground, whether by a jump or off a ledge
GV_LOOP:
  ld a,(TMPA)
  or a
  ret z
  ld a,(SLOTS+1)
  ld b,a             ; the hero's y
  ld a,(TMPA)
  bit 7,a
  jr nz,GV_UP
  inc b              ; one pixel down
  ld a,b
  cp 177
  jr nc,GV_STOP      ; the bottom of the screen
  ; A pixel that keeps the feet in the row of cells they are in meets
  ; nothing the hero was not already clear of, so only the pixel that takes
  ; them into the next row is worth a look at the room: four of them a frame,
  ; each with the whole block of cells looked at, was a third of the frame.
  ld a,(SLOTS+1)
  add a,15
  and 7
  cp 7
  jr nz,GV_MOVED
  jr GV_TEST
GV_UP:
  ld a,b
  or a
  jr z,GV_STOP       ; the top of the screen
  dec b              ; one pixel up
  ld a,(SLOTS+1)
  and 7
  jr nz,GV_MOVED     ; the head is in the row of cells it was in
GV_TEST:
  ld a,b
  ld (TMPY),a
  ld a,(SLOTS)       ; the hero's x
  ld c,a
  call SOLIDAT
  or a
  jr nz,GV_STOP
  ld a,(TMPY)
  ld b,a
GV_MOVED:
  ld a,b
  ld (SLOTS+1),a
  ld a,(TMPA)
  bit 7,a
  jr nz,GV_UPNEXT
  dec a
  ld (TMPA),a
  jr GV_LOOP
GV_UPNEXT:
  inc a
  ld (TMPA),a
  jr GV_LOOP
GV_STOP:
  xor a
  ld (JUMPV),a
  ld (JUMPUP),a      ; no rise left in it
  ld (AIRB),a        ; stopped on something, so back on its feet
  ret

; Zero in A when nothing solid is under the hero's feet.
GV_GROUND:
  ld a,(SLOTS+1)
  inc a
  ld b,a
  ld a,(SLOTS)       ; the hero's x
  ld c,a
  call SOLIDAT
  ret

; An arc jump: in the air, with no left or right key held, the hero keeps
; going the way it faces, so the action key alone carries it over a gap. The way
; it faces is kept in FACING: the slot's own byte is the animation list, and a
; hero standing still is on the idle one, so it says nothing about the way it was
; walking when it left the ground. AIRB says whether the hero is in the air at
; all, so the arc keeps going through the top of the jump, where the drop to its
; fall has come to nothing, and off a ledge as well as out of a jump.
GV_DRIFT:
  ld a,(JUMPARC)
  or a
  ret z              ; this game jumps straight up
  ld a,(AIRB)
  or a
  ret z              ; on the ground
  ld a,(KEYBITS)
  and 3              ; left or right held: MOVE already steers
  ret nz
  ld a,(FACING)
  or a
  jr nz,GV_ARC_LEFT
  ld a,(SLOTS)
  cp 240
  ret nc
  ld b,a
  ld a,(TMPV)
  add a,b
  ld (TMPX),a
  ld c,a             ; the x the hero would move to
  ld a,(SLOTS+1)     ; the hero's y
  ld b,a
  call SOLIDAT
  or a
  ret nz
  ld a,(TMPX)
  ld (SLOTS),a
  xor a
  ld (SLOTS+5),a     ; the hero faces the way the arc carries it
  ret
GV_ARC_LEFT:
  ld a,(SLOTS)
  or a
  ret z
  ld b,a
  ld a,(TMPV)
  ld c,a
  ld a,b
  sub c
  ld (TMPX),a
  ld c,a             ; the x the hero would move to
  ld a,(SLOTS+1)     ; the hero's y
  ld b,a
  call SOLIDAT
  or a
  ret nz
  ld a,(TMPX)
  ld (SLOTS),a
  ld a,1
  ld (SLOTS+5),a     ; the hero faces the way the arc carries it
  ret

RIGHTLINK:
  ld a,1
  call LINKAT
  cp 255
  ret z
  ld b,0
  jp GOROOM
LEFTLINK:
  xor a
  call LINKAT
  cp 255
  ret z
  ld b,1
  jp GOROOM
UPLINK:
  ld a,2
  call LINKAT
  cp 255
  ret z
  ld b,3
  jp GOROOM
DOWNLINK:
  ld a,3
  call LINKAT
  cp 255
  ret z
  ld b,2
  jp GOROOM

LINKAT:
  ld e,a
  ld d,0
  ld a,(ROOMNO)
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,de
  ld de,ROOMLINKS
  add hl,de
  ld a,(hl)
  ret

GOROOM:
  push bc
  push af
  ld a,3
  call PLAYSFX      ; the room change effect
  pop af
  call LOADROOM
  call DRAWROOM
  call SPAWN
  call PLACESTART
  ld a,1
  ld (NORE),a
  pop bc
  ld ix,SLOTS
  ld a,b
  or a
  jr nz,GR_1
  xor a
  ld (ix+0),a
  jr GR_DONE
GR_1:
  cp 1
  jr nz,GR_2
  ld a,240
  ld (ix+0),a
  jr GR_DONE
GR_2:
  cp 2
  jr nz,GR_3
  xor a
  ld (ix+1),a
  jr GR_DONE
GR_3:
  ld a,176
  ld (ix+1),a
GR_DONE:
  ret

ENEMIES:
  ld ix,SLOTS+SLOTLEN
  ld a,NSLOTS-1
  ld (SLOTCNT),a
  ld a,13
  call SNDWORK
EN_LOOP:
  ld a,(ix+6)
  and 1
  jr z,EN_NEXT
  ld a,(ix+2)
  ld l,a
  ld h,0
  add hl,hl
  ld de,CHARSET
  add hl,de
  ld a,(hl)
  ld (TMPV),a
  inc hl
  ld a,(hl)
  ld (TMPB),a
  ld a,(TMPB)
  cp 1
  jr z,EN_V
  cp 4
  jr z,EN_HOP
  cp 3
  jr z,EN_NEXT
  call ENEMY_H
  jr EN_NEXT
EN_V:
  call ENEMY_V
  jr EN_NEXT
EN_HOP:
  call ENEMY_HOP
EN_NEXT:
  ld de,SLOTLEN
  add ix,de
  ld a,(SLOTCNT)
  dec a
  ld (SLOTCNT),a
  ld a,10
  call SNDWORK
  ld a,(SLOTCNT)
  or a
  jr nz,EN_LOOP
  ret

ENEMY_H:
  ld a,(ix+15)
  or a
  jr z,EH_NEG
  ld a,(ix+0)
  ld b,a
  ld a,(TMPV)
  add a,b
  ld (TMPX),a
  ld a,(ix+12)
  ld b,a
  ld a,(ix+14)
  add a,b
  ld c,a
  ld a,(TMPX)
  cp c
  jr c,EH_MOVE
  jr EH_FLIP
EH_NEG:
  ld a,(ix+0)
  ld b,a
  ld a,(TMPV)
  ld c,a
  ld a,b
  sub c
  ld (TMPX),a
  ld a,(ix+12)
  ld b,a
  ld a,(TMPX)
  cp b
  jr nc,EH_MOVE
EH_FLIP:
  ld a,(ix+15)
  xor 1
  ld (ix+15),a
  ret
EH_MOVE:
  ld b,(ix+1)
  ld a,(TMPX)
  ld c,a
  call SOLIDAT
  or a
  jr nz,EH_FLIP      ; a wall turns it round, as the playtest does, so an
  ld a,(TMPX)        ; enemy whose patrol reaches past a wall never sticks
  ld (ix+0),a        ; against it for the rest of the game
  ret

ENEMY_V:
  ld a,(ix+15)
  or a
  jr z,EV_NEG
  ld a,(ix+1)
  ld b,a
  ld a,(TMPV)
  add a,b
  ld (TMPY),a
  ld a,(ix+13)
  ld b,a
  ld a,(ix+14)
  add a,b
  ld c,a
  ld a,(TMPY)
  cp c
  jr c,EV_MOVE
  jr EV_FLIP
EV_NEG:
  ld a,(ix+1)
  ld b,a
  ld a,(TMPV)
  ld c,a
  ld a,b
  sub c
  ld (TMPY),a
  ld a,(ix+13)
  ld b,a
  ld a,(TMPY)
  cp b
  jr nc,EV_MOVE
EV_FLIP:
  ld a,(ix+15)
  xor 1
  ld (ix+15),a
  ret
EV_MOVE:
  ld a,(TMPY)
  ld b,a
  ld c,(ix+0)
  call SOLIDAT
  or a
  jr nz,EV_FLIP      ; the same for one that patrols up and down
  ld a,(TMPY)
  ld (ix+1),a
  ret

; A hopping enemy: it walks its patrol like any other, and is lifted in an arc
; above the line it walks, so it hops back and forth as it goes. The arc is the
; frame counter and the enemy's own x, so two of them are never in step: it rises
; for sixteen frames and falls for sixteen, fifteen pixels up at its top.
ENEMY_HOP:
  call ENEMY_H
  ld a,(LASTF)
  add a,(ix+0)      ; its own place along the arc
  and 31
  cp 16
  jr c,EHP_UP
  ld b,a
  ld a,31
  sub b             ; coming down: fifteen to nought
EHP_UP:
  ld b,a            ; the height of the hop, nought to fifteen
  ld a,(ix+13)      ; the line it walks along
  sub b
  jr nc,EHP_SET
  xor a             ; as high as the picture goes
EHP_SET:
  ld (ix+1),a
  ret

SOLIDAT:
  ld a,c
  rrca
  rrca
  rrca
  and 31
  ld (TMPC0),a
  ld (TMPC),a
  ld a,c
  add a,15
  rrca
  rrca
  rrca
  and 31
  ld (TMPC1),a
  ld a,b
  rrca
  rrca
  rrca
  and 31
  ld (TMPR0),a
  ld (TMPR),a
  ld a,b
  add a,15
  rrca
  rrca
  rrca
  and 31
  ld (TMPR1),a
  ; The block looked at for something solid is the speaker's own time too.
  ld a,37
  call SNDWORK
SD_ROW:
  ld a,(TMPR)
  cp 24
  jp nc,SD_NONE       ; a row past the room is not part of it
  ld a,(TMPC0)
  ld (TMPC),a
SD_COL:
  ld a,(TMPC)
  cp 32
  jp nc,SD_NEXTROW    ; nor is a column past the room, whose cells are the
                      ; next room's: a hero on the bottom row or at the right
                      ; edge would read those as solid and never move again
  call CELLADDR
  ld a,(hl)
  or a
  jr z,SD_CELL_EMPTY
  call CELLFLAGS
  ld b,a
  and 1
  jr z,SD_CELL_NOT_SOLID
  ; A solid block stops whatever walks into it, and the cell that stopped
  ; it is taken off the note's half period before the walk returns.
  ld a,25
  call SNDWORK
  ld a,1
  ret
SD_CELL_NOT_SOLID:
  ; A door stops whatever does not carry the key of its own colour: with it the
  ; key turns in the lock and the door goes as the hero walks into it, and with
  ; any other key, or none at all, the door is met as a wall.
  ld a,b
  and 32
  jr z,SD_CELL_OPEN     ; not a door, so nothing else stops the walk
  ld a,b
  rlca
  rlca
  and 3
  inc a                ; the colour of the door, one to four
  ld c,a
  ld a,(CARRY)
  cp c
  jr z,SD_CELL_OPEN     ; that key is being carried, so the door opens
  ld a,25
  call SNDWORK
  ld a,c
  ret
SD_CELL_EMPTY:
  ; An empty cell is taken off the note's half period as well, so the speaker
  ; keeps playing while the block is looked at.
  ld a,16
  call SNDWORK
  jr SD_NEXT
SD_CELL_OPEN:
  ld a,23
  call SNDWORK
SD_NEXT:
  ld a,(TMPC)
  inc a
  ld (TMPC),a
  ld b,a
  ld a,(TMPC1)
  cp b
  jp nc,SD_COL
SD_NEXTROW:
  ld a,(TMPR)
  inc a
  ld (TMPR),a
  ld b,a
  ld a,(TMPR1)
  cp b
  jp nc,SD_ROW
SD_NONE:
  ld a,5
  call SNDWORK
  xor a
  ret

CELLADDR:
  ld a,(TMPR)
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  ld a,(TMPC)
  ld e,a
  ld d,0
  add hl,de
  ld de,(ROOMBASE)
  add hl,de
  ret

CELLFLAGS:
  or a
  ret z
  dec a
  ld l,a
  ld h,0
  ld e,l
  ld d,h
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,de
  add hl,de
  ld de,TILEDATA
  add hl,de
  ld de,9
  add hl,de
  ld a,(hl)
  ret

COLLIDE:
  ld ix,SLOTS
  ld a,(ix+0)
  rrca
  rrca
  rrca
  and 31
  ld (TMPC0),a
  ld (TMPC),a
  ld a,(ix+0)
  add a,15
  rrca
  rrca
  rrca
  and 31
  ld (TMPC1),a
  ld a,(ix+1)
  rrca
  rrca
  rrca
  and 31
  ld (TMPR0),a
  ld (TMPR),a
  ld a,(ix+1)
  add a,15
  rrca
  rrca
  rrca
  and 31
  ld (TMPR1),a
  ; A key put down in a cell is left there while the hero still stands in that
  ; cell, so the key it was swapped for is not swapped straight back the next
  ; frame. The cell is forgotten as soon as the hero walks out of it.
  ld a,(SWAPR)
  inc a
  jr z,CO_START        ; no cell is being left alone
  ld a,(TMPR0)
  ld b,a
  ld a,(SWAPR)
  cp b
  jr c,CO_UNMARK       ; the cell is above the hero
  ld b,a
  ld a,(TMPR1)
  cp b
  jr c,CO_UNMARK       ; or below it
  ld a,(TMPC0)
  ld b,a
  ld a,(SWAPC)
  cp b
  jr c,CO_UNMARK       ; or to its left
  ld b,a
  ld a,(TMPC1)
  cp b
  jr nc,CO_START       ; still under the hero, so the key stays put
CO_UNMARK:
  ld a,255
  ld (SWAPR),a
CO_START:
  ; The block the hero stands in is the speaker's own time too.
  ld a,17
  call SNDWORK
CO_ROW:
  ld a,(TMPC0)
  ld (TMPC),a
CO_COL:
  call CELLADDR
  ld a,(hl)
  or a
  jr z,CO_EMPTY
  call CELLFLAGS
  ld c,a
  and 8
  jr nz,CO_GOAL
  ld a,c
  and 2
  jr nz,CO_DEAD
  ld a,c
  and 4
  jr nz,CO_PICK
  ld a,c
  and 16
  jp nz,CO_ITEM
  ld a,c
  and 32
  jp nz,CO_DOOR
  ; A block the hero stands in with nothing in it to do is taken off the
  ; note's half period, so the speaker keeps playing while the block is read.
  ld a,24
  call SNDWORK
  jr CO_NEXT
CO_EMPTY:
  ld a,15
  call SNDWORK
  jr CO_NEXT
CO_GOAL:
  ld a,1
  ld (WON),a
  xor a
  ld (SND_ON),a    ; the tune stops so the goal effect is heard
  ld a,2
  call PLAYSFX
  ret
CO_DEAD:
  call HIT
  ret
CO_PICK:
  call PICKUP
CO_NEXT:
  ld a,(TMPC)
  inc a
  ld (TMPC),a
  ld b,a
  ld a,(TMPC1)
  cp b
  jr nc,CO_COL
  ld a,(TMPR)
  inc a
  ld (TMPR),a
  ld b,a
  ld a,(TMPR1)
  cp b
  jp nc,CO_ROW
  call ENEMYHIT
  ret

; A block the hero picks up: it goes out of the room, and the picture kept
; under every sprite that overlaps that cell is a picture of the block — the
; step after rubs it back in over the level, and the block stands under the
; sprite for the rest of the game. So the sprites are rubbed out before the
; cell is changed, and drawn again over the new level after it.
PICKUP:
  call RESTORE      ; every sprite rubbed out, so the level can be changed
  call BLANKCELL
  ld a,(SCORE)
  inc a
  ld (SCORE),a
  call SETTLE       ; and drawn again over the room without the block
  xor a
  call PLAYSFX      ; the pick up effect
  ret

; The sprites are drawn again over the level as it is now, so the picture each
; of them keeps is the new level's: the bank of the pictures is paged in for
; the drawing, and the level's own cells are put back after it. A 48K build has
; neither bank to page, so nothing is paged at all.
SETTLE:
  ld b,4
  call PAGEBANK
  call DRAWALL
  ld b,6
  jp PAGEBANK

; Take the block in the cell TMPR and TMPC out of the room: the cell is emptied,
; its picture is blanked and the room's own colours go back on its attribute, as
; the room's empty cells are drawn. Clobbers af, bc, de and hl.
BLANKCELL:
  call CELLADDR
  ld (hl),0
  ld a,(TMPR)
  add a,a
  add a,a
  add a,a
  ld b,a
  ld a,(TMPC)
  ld e,a
  call GETADDR      ; the first line of the cell's picture
  ld b,8
BC_BLANK:
  ld (hl),0
  call NEXTROW
  djnz BC_BLANK
  ld a,(TMPR)
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  ld a,(TMPC)
  ld e,a
  ld d,0
  add hl,de         ; the cell's own place in the attributes, thirty two a row
  push hl
  ld de,ATTRS
  add hl,de
  ld (hl),0
  pop hl
  ld de,ATTRMAP
  add hl,de
  ld (hl),0
  ret

; Draw the cell TMPR and TMPC again from the room, as its first drawing did:
; its block's own eight lines and colours, or the blank and the black of an empty
; cell. Clobbers af, bc, de and hl, and draws through SCRPTR, TILEPTR and TMPA.
DRAWCELL:
  ld a,(TMPR)
  add a,a
  add a,a
  add a,a
  ld b,a
  ld a,(TMPC)
  ld e,a
  call GETADDR
  ld (SCRPTR),hl
  call CELLADDR
  ld a,(hl)
  or a
  jr z,DC_BLANK
  dec a
  ld l,a
  ld h,0
  ld e,l
  ld d,h
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,de
  add hl,de
  ld de,TILEDATA
  add hl,de
  ld (TILEPTR),hl
  ld b,8
DC_PIX:
  ld hl,(TILEPTR)
  ld a,(hl)
  inc hl
  ld (TILEPTR),hl
  ld hl,(SCRPTR)
  ld (hl),a
  call NEXTROW
  ld (SCRPTR),hl
  djnz DC_PIX
  ld hl,(TILEPTR)
  ld a,(hl)         ; the block's own ink and paper
  jr DC_ATTR
DC_BLANK:
  ld b,8
DC_CLEAR:
  ld hl,(SCRPTR)
  ld (hl),0
  call NEXTROW
  ld (SCRPTR),hl
  djnz DC_CLEAR
  xor a
DC_ATTR:
  ld (TMPA),a
  ld a,(TMPR)
  ld l,a
  ld h,0
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  add hl,hl
  ld a,(TMPC)
  ld e,a
  ld d,0
  add hl,de         ; the cell's own place in the attributes
  push hl
  ld de,ATTRS
  add hl,de
  ld a,(TMPA)
  ld (hl),a
  pop hl
  ld de,ATTRMAP
  add hl,de
  ld (hl),a
  ret

; A key the hero walks into: it goes into its hands, and the key that was there
; takes its place in the room, so the two are swapped rather than one covering
; the other. The hero carries one key at a time: CARRY is its colour, one to
; four, and nought when its hands are empty. C holds the block's flags, and TMPR
; and TMPC the cell it is in.
CO_ITEM:
  ld a,(SWAPR)
  ld b,a
  ld a,(TMPR)
  cp b
  jr nz,CI_CHECK
  ld a,(SWAPC)
  ld b,a
  ld a,(TMPC)
  cp b
  jp z,CO_NEXT      ; the key put down here: left until the hero walks out
CI_CHECK:
  ld a,c
  rlca
  rlca
  and 3
  inc a             ; the colour of this key, one to four
  ld b,a
  ld a,(CARRY)
  cp b
  jp z,CO_NEXT      ; already carrying this key: it is left where it is
  or a
  jr z,CI_TAKE      ; nothing in hand, so this key is simply taken
  dec a             ; the colour in hand, nought to three
  ld l,a
  ld h,0
  ld de,ITEMTAB
  add hl,de
  ld a,(hl)         ; the block of that colour to put down, or none at all
  ld (TMPA),a
  ld a,(TMPR)
  ld (SWAPR),a
  ld a,(TMPC)
  ld (SWAPC),a      ; this cell keeps its key until the hero walks out of it
  ld a,b
  ld (CARRY),a      ; the key just touched is in hand
  call RESTORE      ; the sprites are rubbed out before the room changes
  call CELLADDR
  ld a,(TMPA)
  ld (hl),a         ; and the key that was carried lies in this cell
  call DRAWCELL     ; drawn in its own picture and colours
  call SETTLE       ; and the sprites drawn again over it
  xor a
  call PLAYSFX      ; the pick up effect
  jp CO_NEXT
CI_TAKE:
  ld a,b
  ld (CARRY),a
  call RESTORE      ; the sprites are rubbed out before the key goes
  call BLANKCELL
  call SETTLE       ; and drawn again over the room without it
  xor a
  call PLAYSFX
  jp CO_NEXT

; A door the hero walks into: the key of its own colour opens it. The key is
; kept in hand rather than turned in the lock, so a door two blocks high, the
; height of the hero, opens in both its cells as it is walked into. Any other
; key, or none at all, leaves the door shut.
CO_DOOR:
  ld a,c
  rlca
  rlca
  and 3
  inc a
  ld b,a
  ld a,(CARRY)
  cp b
  jp nz,CO_NEXT
  call RESTORE      ; every sprite rubbed out, so the door can be changed
  call BLANKCELL
  call SETTLE       ; and drawn again over the room, without the door
  xor a
  call PLAYSFX
  jp CO_NEXT

ENEMYHIT:
  ld ix,SLOTS+SLOTLEN
  ld a,NSLOTS-1
  ld (SLOTCNT),a
EU_LOOP:
  ld a,(ix+6)
  and 1
  jr z,EU_NEXT
  ld a,(SLOTS)
  ld b,a
  add a,16
  ld d,a
  ld a,(ix+0)
  ld c,a
  cp d
  jr nc,EU_NEXT
  ld a,c
  add a,16
  ld d,a
  ld a,b
  cp d
  jr nc,EU_NEXT
  ld a,(SLOTS+1)
  ld b,a
  add a,16
  ld d,a
  ld a,(ix+1)
  ld c,a
  cp d
  jr nc,EU_NEXT
  ld a,c
  add a,16
  ld d,a
  ld a,b
  cp d
  jr nc,EU_NEXT
  call HIT
  ret
EU_NEXT:
  ld de,SLOTLEN
  add ix,de
  ld a,(SLOTCNT)
  dec a
  ld (SLOTCNT),a
  jr nz,EU_LOOP
  ret

HIT:
  ld a,1
  call PLAYSFX      ; the hit effect
  ld a,2
  call SETFLASH     ; a red border says a life went
  ld a,(LIVES)
  dec a
  ld (LIVES),a
  or a
  jr nz,HT_DIE
  call NEWGAME      ; out of lives: back to the first level
  ret
HT_DIE:
  ld a,(DEATHFR)
  or a
  jr z,HT_RESPAWN   ; this hero has no death animation
  ld (DYING),a      ; it plays, then the hero comes back
  ld a,5
  ld (SLOTS+5),a    ; the death pictures
  ret
HT_RESPAWN:
  jp RESPAWN

; ---------------------------------------------------------------- data

; The font of the panel and of the title: a nought to a nine, then the letters
; A to Z, then a space and a dash, each eight lines of four pixels, the pixels
; in the four top bits of the byte. The letters are in the order of the
; alphabet, so the game's own name — whatever it was given — is a letter of the
; title (js/engine-data.js writes it out in this order).
FONT:
  db 6,9,9,9,9,9,6,0     ; 0
  db 2,6,2,2,2,2,7,0     ; 1
  db 6,9,1,2,4,8,15,0    ; 2
  db 14,1,1,6,1,1,14,0   ; 3
  db 9,9,9,15,1,1,1,0    ; 4
  db 15,8,14,1,1,9,6,0   ; 5
  db 6,8,8,14,9,9,6,0    ; 6
  db 15,1,2,2,4,4,4,0    ; 7
  db 6,9,9,6,9,9,6,0     ; 8
  db 6,9,9,7,1,1,6,0     ; 9
  db 6,9,9,15,9,9,9,0    ; A
  db 14,9,9,14,9,9,14,0  ; B
  db 6,9,8,8,8,9,6,0     ; C
  db 14,9,9,9,9,9,14,0   ; D
  db 15,8,8,14,8,8,15,0  ; E
  db 15,8,8,14,8,8,8,0   ; F
  db 6,9,8,11,9,9,7,0    ; G
  db 9,9,9,15,9,9,9,0    ; H
  db 14,4,4,4,4,4,14,0   ; I
  db 7,2,2,2,2,10,4,0    ; J
  db 9,10,12,8,12,10,9,0 ; K
  db 8,8,8,8,8,8,15,0    ; L
  db 9,15,15,9,9,9,9,0   ; M
  db 9,13,15,11,9,9,9,0  ; N
  db 6,9,9,9,9,9,6,0     ; O
  db 14,9,9,14,8,8,8,0   ; P
  db 6,9,9,9,9,15,1,0    ; Q
  db 14,9,9,14,10,9,9,0  ; R
  db 7,8,8,6,1,1,14,0    ; S
  db 7,2,2,2,2,2,7,0     ; T
  db 9,9,9,9,9,9,6,0     ; U
  db 9,9,9,9,9,6,6,0     ; V
  db 9,9,9,9,9,15,6,0    ; W
  db 9,9,6,6,6,9,9,0     ; X
  db 9,9,6,2,2,2,2,0     ; Y
  db 15,1,2,4,8,8,15,0   ; Z
  db 0,0,0,0,0,0,0,0     ; a space
  db 0,0,0,15,0,0,0,0    ; a dash
; A number's places, from the hundreds down.
DIVS: db 100,10,1
; The colour of the key in hand: none, red, yellow, green, blue.
KEYLETTER: db 37,27,34,16,11

  ds 4
@@DATA@@

SLOTS:
  ds 162
SLOTBUF:
  ds 432
ATTRMAP:
  ds 768
; The cells of a sprite's block that hold one of its pixels: marked by
; ATTRSPRITE as it reads the sprite's own lines, so a cell the sprite leaves
; empty keeps the room's colours.
CELLFLAG:
  ds 9
SPKV: db 0
WON: db 0
SCORE: db 0
; The key the hero carries: one to four for its colour, and nought for empty
; hands. SWAPR and SWAPC are the cell a key was last put down in, so the key the
; hero swapped for is not swapped straight back while it stands there.
CARRY: db 0
SWAPR: db 255
SWAPC: db 255
LIVES: db 0
ROOMNO: db 0
SLOTCNT: db 0
SLOTP: dw 0
ROOMBASE: dw 0
STARTX: db 0
STARTY: db 0
CELLPTR: dw 0
SCRPTR: dw 0
TILEPTR: dw 0
ATTRMPTR: dw 0
ROWR: db 0
COLR: db 0
ROWC: db 0
SPRPTR: dw 0
TMPX: db 0
TMPY: db 0
TMPATTR: db 0
; The block a sprite is being drawn from, kept while its rows are drawn, so its
; paper is known without reading the slot through IY (see DRAWALL).
TMPBLK: db 0
; Where the block of cells a sprite's colours go on starts, in the picture's
; attributes and in the room's own colours.
TMPCELL: dw 0
TMPRCELL: dw 0
TMPCOLS: db 0
TMPC: db 0
TMPC0: db 0
TMPC1: db 0
; The column ATTRBACK puts a block of the room's colours back at: kept apart from
; TMPC, which is the cell a pickup or a door was found in and has to survive the
; sprites being rubbed out before that cell is blanked (see ATTRBACK).
ABCOL: db 0
TMPR: db 0
TMPR0: db 0
TMPR1: db 0
TMPV: db 0
TMPB: db 0
TMPN: db 0
ENEMYN: db 0
OBJPTR: dw 0
; The exits of the room being read: where the list is and how many are left.
EXITP: dw 0
EXITN: db 0
; The panel's own working values: the digits of a number, the number itself,
; and the score, the lives and the key it was last drawn with, so a frame that
; changes none of them leaves it alone. PANELC says a sprite has walked into the
; panel's own row, or a level has been loaded over it, so it is drawn again.
HUDDP: dw 0
HUDN: db 0
HUDV: db 0
HUDD: db 0
HUDZ: db 0
PANELS: db 0,0,0
PANELC: db 1
KEYBITS: db 0
; The action key was down on the step before: the jump is a press of the key's
; own, so a key held down does not jump the hero again the moment it lands,
; and the press that starts the game off its title is no jump either (see
; GRAVITY and TITLE).
KEYH: db 0
; The letters of a line of the title still to draw.
TITLEN: db 0
JUMPV: db 0
; The pixels of a jump's rise still to go, and the height the jump height
; setting is in pixels: v(v+1)/2 for the setting v, which is the height a jump
; had when the hero rose at the setting's own speed, so a game keeps its jump.
JUMPUP: db 0
JHEIGHT:
  db 0,1,3,6,10,15,21,28,36,45,55,66,78
; Whether the hero is off the ground: set by every step it takes in the air and
; cleared when something stops it, so the jump is only taken with its feet on a
; block and the arc keeps going through the top of the jump.
AIRB: db 0
; The way the hero faces: 0 right, 1 left. It is kept apart from the slot's
; animation list, which holds the idle pictures while the hero stands still, so
; the arc jump still knows the way it was walking when it left the ground.
FACING: db 0
DYING: db 0
TMPA: db 0
NORE: db 0
KEYVAL: db 0
KEYCOUNT: db 0
SND_ON: db 0
SND_PTR: dw 0
SND_DELAY: dw 0
; The steps of the note's half period still to play.
SND_REM: dw 0
; The steps of a slice still to play: a slice is spent whether a toggle falls
; in it or not, so a note shorter than a slice toggles twice in one.
SND_SL: db 0
SND_FRAMES: dw 0
SND_LEFT: db 0
SND_SFX: db 0
SND_SFD: dw 0
SND_STEP: dw 0
SND_FR: db 0
SND_SAVE: dw 0
FLASHT: db 0
FLASHC: db 0
WINT: db 0
LASTF: dw 0
; A 128 build puts the pictures of the sprites in the bank of their own, and
; they come last of all: the code, its tables and every number the engine keeps
; stay in the page the code sits in, so a paged window never hides the game's
; own state from it (see the end of buildGameData in js/engine-data.js).
@@PICTURES@@
`;
