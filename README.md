# ZX Spectrum 48K / 128K

A ZX Spectrum emulator that runs in the browser, on a phone or a tablet, in
portrait or landscape.

## Getting started

The app opens on a splash: the maker's name in letters of every colour over a
starburst of gold, and beneath it the note that Amstrad gave its permission in
1999 to distribute the boot ROMs. The splash stays until a key or a tap, so it is
read at any pace, and the key that clears it is not typed into the machine.

The emulator brings no ROM of its own, so it opens blank — a black screen with a
white border — and it stays blank until a Sinclair ROM is imported: no picture,
no BASIC and no tape is read without one. Basic commands and cassette loading
need a ROM with BASIC in it. Import your own:

1. **MENU → Boot ROMs → ROM 1 · 48 BASIC** and pick a 16 KB `48.rom` — the
   ROM the 48K runs, and the 128's second chip. A 48 BASIC of your own works as
   well — a modified one, a translated one, or one whose messages were taken out:
   it is typed at once it has booted, and whether it took `LOAD ""` is read back
   off its edit line.
2. A 128 takes **two** 16 KB ROMs, and each has its own slot there: **ROM 0 · 128
   editor** is its editor and menu, and **ROM 1 · 48 BASIC** is the image a 48K
   runs, which both machines share. The free set comes as two files — pick both at
   once and each goes in its own slot — or pick one 32 KB file that holds the
   pair, ROM 0 first. An image goes in the slot its own words say it is, or its
   name where they do not, so the two can be picked in either order, from either
   IMPORT.
3. Both images are kept in IndexedDB on this device, so they are only imported
   once. That store belongs to the address the app is served from, so each copy
   of it keeps its own: a ROM imported on the preview link reads **none
   imported** on the published one, and on the GitHub Pages copy, and is imported
   once on each. **MENU → Debug → DEBUG REPORT** says which ROMs the copy
   running is given, so it tells which store that is. **UNLOAD BOOT ROMS** in the
   same panel removes them again and puts the emulator back to a blank machine,
   ready for a different set.

## Loading a game the way it loaded in 1982

1. **MENU → Game → Load Tape or Snapshot** and pick a `.tap`, `.tzx`, `.sna`
   or `.z80` file. A ROM with the loading routine and BASIC in it has to be
   imported first: the emulator has no ROM of its own.
2. A tape is inserted, the machine resets, the ROM is told to load with typed
   keys, and the tape starts: pilot tone, headers, checksums and the sound of the
   tape all come from the real ROM's loading routine. While that routine is
   running the machine goes as fast as the phone allows, so a load that took a
   minute in 1982 takes a second or two, with the loading stripes on the screen.
   A 48K game asks `LOAD ""` (the ROM's own command); on a 128 the menu's
   **48 BASIC** bar is picked and `LOAD ""` is typed at that editor, since a 48K
   game cannot run in 128 BASIC. A tape made for the 128 itself — one whose name
   says AGD — is loaded by the menu's **Tape Loader** bar instead.
   **RESET MACHINE** does the same with the tape that is already in the machine:
   it resets, types the load and starts the tape. A machine with no BASIC ROM is
   not typed at — the emulator says which ROM to import instead of leaving the
   keys on its screen as other characters.
3. The bar a 128's menu picks is read back off the highlight the menu draws, so
   a key the ROM drops while it is still drawing the menu cannot leave the
   highlight on the bar below — the Tape Tester, whose own program is not a load
   at all. For a 48K game the machine then comes up at 48 BASIC's edit line,
   where `LOAD ""` is typed; for an AGD tape the Tape Loader is the load itself.
   AGD 4.x and the other programs written for the 128 itself need 128 BASIC:
   the top bar and its Tape Loader load them in 128 BASIC, and such a program
   cannot load in 48 BASIC at all, since its parts live in the other RAM banks.
4. When the game has loaded, **SAVE STATE** stores the whole machine — RAM, CPU,
   ROMs, AY, tape position — so it can be resumed instantly from
   **MENU → Save states**.
5. A game that loads a later part from its tape (a multi-load) asks for it in the
   middle of play: the ROM's loading routine is recognised — 48 BASIC's, and on a
   128 the editor ROM's own — so the tape starts itself, and is rewound first
   when it has run to its end, and such a load is quick on either machine. A
   snapshot has no tape to give, so the emulator says on screen when a game is
   waiting for one — load that game's `.tap` or `.tzx` from the library
   instead.

## A library of games

**MENU → Games library** keeps a collection on this device, so it is imported
once instead of picked out of the Files app every time.

1. **IMPORT FOLDER** imports a whole folder in one go: every `.tap`, `.tzx`,
   `.sna` and `.z80` in it and in its subfolders is stored, with the count and
   the file being read shown above the list. Instructions, artwork and other
   files beside the games are left out. On a phone or tablet the folder pick is
   a multi-file pick, so its games are selected there instead.
2. **IMPORT FILES** picks several games at once. Importing the same folder
   again replaces its games by name and size instead of doubling them.
3. **LOAD**, or a tap anywhere on a game's row, does what picking it in the
   tape section does: a tape is inserted, the machine resets and the ROM loads it
   straight away, a snapshot is loaded straight in. **DELETE** removes one game,
   and the search box narrows a long list.
4. **IMPORT SHIPPED GAMES** puts the game that comes with the emulator in the
   library — its tape and its two snapshots, which run on a 48K and a 128 alike —
   so it is played without the Files app. The game is built from its own project
   by the game maker's engine it is made with, rather than kept as an export an
   older engine made, and a game left in the library or in the machine's tape by
   an older engine is built again when the app opens: an older export keeps the
   bugs its engine had — sprites off the picture for a frame at a time, and a
   tune that is sharp and chopped.
5. **REMOVE ALL GAMES** empties the library — the whole folder was imported by
   mistake, say. It is offered only once the library holds something, and it asks
   for a second tap within a few seconds before anything is removed, since the
   games are only on this device.

The library is kept in IndexedDB on this device, beside the boot ROMs and the
save states, and like them under the address the app is served from: a copy on
another link has a library and save states of its own.

## Controls

- **Joystick** at the bottom of the left column in landscape, with **FIRE** across
  the picture on the right and **KEYBOARD** at the top of that column: drag the
  thumb for eight directions, **FIRE** for the fire button. Kempston (port 0x1F,
  and every other port that decodes A5 low) and the Sinclair/QAOP/Cursor keyboard
  layouts are selectable in the menu. Kempston also holds the Spectrum's own
  cursor keys — CAPS SHIFT with 5, 6, 7 and 8 — and the QAOP keys with SPACE, plus
  0 while FIRE is down, so a game or an editor that reads only the keyboard, a game
  maker's say, is driven by the stick too; held down, they take the cursor on as a
  held key did.
- **STICK or D-PAD** in **MENU → Joystick** changes the control itself: a stick
  for fine control, or a cross of four fixed directions whose corners give the
  diagonals, which suits games that only know four ways to go.
- **Xbox controller** — wired or Bluetooth — drives the same joystick through the
  browser's Gamepad API: the left stick or D-pad moves, and A, B, X, Y or either
  trigger fires. The Joystick panel in the menu says when a controller is
  connected. A controller button also clears the splash, and that press is not
  given to the machine; the on-screen stick, FIRE and keyboard keep working
  alongside it.
- **KEYBOARD** shows the Spectrum keyboard under the picture, over the joystick
  row, which stay usable: CAPS SHIFT and SYMBOL SHIFT latch, so SYMBOL SHIFT and
  then a key gives you the symbol written under it. A keyword is not a shifted
  key: in 48 BASIC a letter key is the keyword itself, so **X** types CLEAR,
  **P** PRINT and **J** LOAD with no shift at all, and the two shifts together
  are the ROM's extended mode — CAPS SHIFT with SYMBOL SHIFT and then E is ATN,
  and a three-key press is read as one shift and one key, so CLEAR never comes
  of it. 128 BASIC has no keyword keys: its words are typed letter by letter,
  CLEAR as **C L E A R** included. The line under the keys says how the ROM in
  the machine takes them. **SHIFT LOCK** in the row above the keyboard holds
  CAPS SHIFT down until it is tapped again, so a whole line comes out in shifted
  symbols; the chip reads UNLOCK while the lock is on. A tape with AGD in
  its name — a game maker's own editor — puts the keys up by itself as it is
  loaded, since that screen is typed at more than played.
- **PAUSE** freezes the machine; **MENU** has the machine type, ROMs (import and
  unload), tape controls, save states, joystick type, volume, scanlines and the
  option to hide the border. Under the machine type it also shows the speed: at
  50 Hz the emulator keeps up with the machine's own clock, and the percentage
  is how much of the phone's time it takes. Beside it are the value the stick is
  sending and the ports the game has read since it started, which is what says
  whether a game that will not be steered is being given the stick at all.
- **+ and −** at the top right of the picture zoom the action in and out: from
  half the fitted size up to three times it. While it is zoomed in, drag the
  picture itself to follow the action. Every game starts fitted again, and so does
  a machine that boots, so a picture left zoomed never hides the next one.

## Reporting a stutter or a sound that stops

**MENU → Debug → DEBUG REPORT** takes the numbers the emulator keeps — how often
animation frames arrive and what each one costs, how many machine frames run in a
second and how many the clock owed and lost, and what the sound card is given
against what the machine makes — and shows them in the menu. **COPY REPORT** puts
the same text on the clipboard, ready to paste where it can be read; where the
clipboard is refused, the text is left selected in the box for a long press. The
report is taken while the game runs, so it is taken at the moment the game
stutters or goes quiet. **SELF TEST** beside it runs the same 65 checks over the
CPU, the ULA, the tape, the AY, the snapshots, the ROMs, the sound and the
machine that `selftest.html` runs, and lists them in the same box — a machine
that is stopped or wrong says so there.

**Live stats over the picture**, the switch above the buttons, puts the last
second's numbers over the picture itself: ticks and machine frames a second, the
samples the machine made against the ones the card asks for, the queue at that
moment, and how many pulls found it short. The report is read out of the menu
afterwards and says the rest of it.

Its **DIAGNOSIS** lines are worked out from the numbers above them rather than
read off a legend, and each names one part and how far behind it is. Frames well
under 50 a second, or a loop costing more than half a frame, with the machine
short of the fifty a second its own clock owes, is the phone: the music goes
with the samples the machine does not get to make. Late animation frames the
machine paid back are the phone's own delay and no limit on the machine, which
runs its own fifty all the same, and the lines say so. A machine short of the
fifty a second its own clock owes says which of the two took the frames — a debt
longer than the quarter of a second the loop keeps, or the clocks dropped at a
stop — and each frame lost is the samples the card is not given. A page held up
for longer than that quarter of a second is no second of play, though: iOS
stopped sending animation frames and the timer with them, or a spell of work held
the thread, and the machine did not run in it at all. The report counts it apart,
the machine's own clock starts again from the frame after it, and the queue is
emptied and its cushion put back then — the report's play time leaves the spell
out, so the machine keeps its own fifty frames a second and makes the 48,000
samples the card asks for, rather than running 49.2 frames a second and 852
samples short for the rest of the run. A machine that makes fewer samples a
second than the card asks for drains the queue by the difference, and the
cushion of silence it is kept ahead by is what stops a pull finding it empty
until that drains it. That cushion is 280 ms: the twelve frames a late
animation frame may be owed, 240 ms, and a pull of 1,024 samples, 21 ms, more —
a pull that comes inside a late frame finds the cushion, where 80 ms was drained
by a frame 82 ms late and the queue fell to 9 ms with two pulls 714 samples
short — and the queue is trimmed over 350 ms. The line and the verdict on the
samples are worked out from the same rounding of the two rates, so a machine
making 47,992 samples/s where the card asks 48,000 reads as 8 short a second in
both, the frames the clock dropped at a stop being the samples the card is not
given and the cushion that covers them named beside them, rather than a verdict
that calls that the 48,000 the card asks for.
Samples missing with the queue short is the crack the ear hears, and the lines
beside it say what was put back or dropped around it, the queue's low against
its cushion, and the longest wait between two animation frames. A card the
report calls away is iOS holding the sound away from the page — a call or
another app on the phone — which nothing is heard through until it is given
back. And a tune that has stopped is in the last lines: the AY written to, or
the beeper's flips a second on a 48K, which has no AY at all. Every rate it
gives is a second of play, which is the time the machine ran in — a pause, a
page left away, a page held up and a tape load it raced are not a phone that is
too slow — and **LAST SECONDS** lists the last eight of them, each divided by
the time its own turns ran in, so a drift the whole run's average hides is read
as the second it happened in.

## What is emulated

- **Z80 CPU**: the full instruction set, prefixed instructions (CB, ED, DD, FD,
  DDCB), interrupts in IM 0, 1 and 2, HALT and the EI delay.
- **ULA**: 448 × 312 raster from 224 T-states per line and 312 lines, screen and
  border drawn from RAM with flashing, ink/paper/bright attributes, border
  changes recorded per frame, 50 Hz frame interrupt, keyboard matrix on port 0xFE
  and the EAR tape input on bit 6.
- **Sound**: the 1-bit beeper sampled from port 0xFE bit 4, and the 128's
  AY-3-8912 (three tone channels, noise, envelope) clocked at half the CPU.
- **Machine**: 48K (16 KB ROM, 48 KB RAM) and 128K (two 16 KB ROMs, 128 KB RAM
  in three paged slots, AY), paging through port 0x7FFD.
- **Tape**: TAP and TZX (standard, turbo, pure tone/pure data, pulse sequences,
  loops, pauses) turned into an EAR timeline in T states, so the ROM loads them
  itself.
- **Boot ROM**: none. A machine with no Sinclair ROM imported holds a page of
  zeroes, which runs nothing and draws nothing, so it is blank with a white
  border and reads no key until a ROM is imported.
- **Snapshots**: `.sna` (48K and 128K) and `.z80` (v1, v2, v3).

`selftest.html` runs 65 checks over the CPU, ULA, tape, AY, snapshots, ROMs, the
sound and machine code, and reports pass or fail in the page.
