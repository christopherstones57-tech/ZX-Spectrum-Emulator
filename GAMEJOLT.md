# Game Jolt publishing

The emulator's Game Jolt page is live at <https://gamejolt.com/games/zx-spectrum-emulator/1135231> (Early Access, All Ages), with version **0.1.1** published: a Browser **HTML** build for **Play** and `ZX-Spectrum-Emulator-Windows.zip` for the Windows **Download**. The repository builds both from source on GitHub Actions and keeps the latest zips on the `gamejolt-build` branch for Game Jolt to fetch.

## Game Jolt page

| Item | Value |
| --- | --- |
| Game page | <https://gamejolt.com/games/zx-spectrum-emulator/1135231> (game ID `1135231`) — published |
| Package | ZX Spectrum Emulator (`1169206`), free, primary |
| Release | `0.1.1` (release ID `1583983`) — published with 2 builds |
| Maturity | All Ages |
| Thumbnail | uploaded (1280×720 PNG) on the Design tab |
| Website link | <https://christopherstones57-tech.github.io/ZX-Spectrum-Emulator/> |
| Repository | <https://github.com/christopherstones57-tech/ZX-Spectrum-Emulator> |
| Browser build | `ZX-Spectrum-Emulator-browser.zip`, 233 KB, `HTMLActive` at **1000 × 750** |
| Windows download | `ZX-Spectrum-Emulator-Windows.zip`, with `ZX Spectrum Emulator.exe` at the root, `DownloadableActive` for **Windows** and **Windows 64-bit**, launch option `ZX Spectrum Emulator.exe` |
| Latest zips | <https://raw.githubusercontent.com/christopherstones57-tech/ZX-Spectrum-Emulator/gamejolt-build/ZX-Spectrum-Emulator-browser.zip> and <https://raw.githubusercontent.com/christopherstones57-tech/ZX-Spectrum-Emulator/gamejolt-build/ZX-Spectrum-Emulator-Windows.zip> |
| Repository secrets | `GAMEJOLT_GAME_ID` and `GAMEJOLT_PACKAGE_ID` set; `GJPUSH_TOKEN` still needed for automatic GJPush uploads |

The game page, package, thumbnail, maturity rating, release `0.1.1` (with the Xbox controller support) and its two build cards are complete. Optional extras on the Design tab are a 1280×320 Game Header and in-context screenshots.

## What the workflow does

`.github/workflows/gamejolt.yml` runs on every push to `main` that touches the app, the launcher or the workflow, and on **Actions → Publish to Game Jolt → Run workflow**. It has three jobs:

- **windows** (windows-latest) — runs the launcher tests in `windows/`, builds `ZXSpectrum.exe` from `windows/` with Go (`GOOS=windows GOARCH=amd64`, no console window), checks that it starts with the `MZ` program header, and attaches it to the run as the `zx-spectrum-windows-exe` artifact.
- **publish** (ubuntu, after **windows**) — packs the app's own files listed in `scripts/gamejolt-files.txt` twice:
  - `ZX-Spectrum-Emulator-browser.zip`: `index.html`, its scripts, its stylesheet and the icons, with `index.html` at the root. This is the build Game Jolt plays in the page.
  - `ZX-Spectrum-Emulator-Windows.zip`: the same files plus `ZX Spectrum Emulator.exe` at the root, stored whole. This is the download Windows players unzip and run.
  - It checks that `index.html` is at the root of the browser zip and `ZX Spectrum Emulator.exe` is at the root of the Windows zip, writes `SHA256SUMS.txt`, attaches the two zips and the checksums to the run as the `gamejolt-browser-build`, `gamejolt-windows-build` and `gamejolt-checksums` artifacts, and force-pushes the zips to the one-commit `gamejolt-build` branch so `raw.githubusercontent.com` serves them to the Game Jolt dashboard (CORS `*`).
- **upload** (ubuntu, after both) — when `GJPUSH_TOKEN` is set, downloads the two zips and uploads both to the same Game Jolt release with Game Jolt's official [GJPush](https://github.com/gamejolt/cli) CLI. The browser zip goes first with `--browser` (creating the release); the Windows zip follows without `--browser`, which is GJPush's downloadable build mode. The release version is `0.1.<run number>` automatically, or the `release` input given when the workflow is run by hand. Without the secret the job stays green and prints a notice, and the zips remain on the `gamejolt-build` branch and in the run's artifacts.

## Repository secret

Add **GJPUSH_TOKEN** at <https://github.com/christopherstones57-tech/ZX-Spectrum-Emulator/settings/secrets/actions>:

| Secret | Value | Notes |
| --- | --- | --- |
| `GJPUSH_TOKEN` | GJPush service API token | required for future automatic GJPush uploads |
| `GAMEJOLT_GAME_ID` | `1135231` | set; the workflow also defaults to this game ID |
| `GAMEJOLT_PACKAGE_ID` | `1169206` | set; the workflow also defaults to this package ID |

GJPush is Game Jolt's experimental upload CLI. Its token is handed out by Game Jolt (yariv@gamejolt.com); a normal Game Jolt API key is not the same thing. Tokens are requested with the Game Jolt profile and game page links — for this game, <https://gamejolt.com/@Stonky73> and <https://gamejolt.com/games/zx-spectrum-emulator/1135231>. Releases `0.1.0` and `0.1.1` were uploaded from the `gamejolt-build` zips through the dashboard because the token is not set yet; once the token is in the secret, the next push or **Run workflow** uploads both builds automatically.

## Build cards

The live `0.1.1` cards already have their fields set: the browser build is **Width `1000`**, **Height `750`** (`HTMLActive`), and the Windows zip has **Windows** and **Windows 64-bit** ticked with launch options **`ZX Spectrum Emulator.exe`** (`DownloadableActive`). GJPush does not set platform ticks or HTML embed sizes itself, so after a future automatic upload those fields belong on the new release's build cards.

## Uploading without the token

The latest zips are always on `gamejolt-build`, and every workflow run also attaches the browser zip, the Windows zip and `SHA256SUMS.txt` under **Actions → Publish to Game Jolt → latest run → Artifacts**. From the package's release edit tab at <https://gamejolt.com/dashboard/games/1135231/packages/1169206>, fetch the raw zips, set the build fields as above and click **Publish Release**.

## Windows launcher

`windows/` holds a small Go program that serves the app's own files on `127.0.0.1` and opens them in Edge, Chrome or Brave in a window with no address bar (`--app=`). The ports are 47821–47826, and the window keeps its own profile in `%LocalAppData%\ZX Spectrum Emulator` so imported boot ROMs, games and save states stay in the window. If no Edge, Chrome or Brave is found, the address is handed to the default browser and the program serves the files for 30 minutes after the last request. `windows/main.go` only serves files inside the unpacked folder; every request is read as a path inside it. `ZX Spectrum Emulator.exe` is at the root of the Windows zip, and the app's files are beside it.

The program is not code-signed, so Windows SmartScreen shows an "Unknown publisher" warning on first run: choose **More info → Run anyway**. The folder unzipped from the Windows zip is the whole app; no internet is needed.

## Listing copy

**Title:** ZX Spectrum Emulator

**Short description:** A ZX Spectrum 48K / 128K emulator that runs in your browser, on a phone or tablet, or as a downloadable Windows app. Import your own Sinclair boot ROMs and load .tap, .tzx, .sna and .z80 games. Offline, no account, no uploads.

**Tags:** `#zxspectrum #spectrum #emulator #retro #8bit #sinclair #windows #browser`

**Long description:**

A ZX Spectrum 48K / 128K emulator that runs in your browser and as a downloadable Windows app. Both work offline: the boot ROMs you import, the games in your library and your save states stay on your device.

What is emulated
- Z80 CPU: the full instruction set, prefixed instructions (CB, ED, DD, FD, DDCB), interrupts in IM 0, 1 and 2, HALT and the EI delay.
- ULA: 448 x 312 raster, screen and border drawn from RAM with flashing and ink/paper/bright attributes, border changes recorded per frame, the 50 Hz frame interrupt, the keyboard matrix on port 0xFE and the EAR tape input on bit 6.
- Sound: the 1-bit beeper and the 128's AY-3-8912 (three tone channels, noise and envelope) clocked at half the CPU.
- Machine: 48K (16 KB ROM, 48 KB RAM) and 128K (two 16 KB ROMs, 128 KB RAM in three paged slots, AY), paging through port 0x7FFD.
- Tape: TAP and TZX (standard, turbo, pure tone/pure data, pulse sequences, loops and pauses) turned into an EAR timeline in T states, so the ROM loads them itself.
- Snapshots: .sna (48K and 128K) and .z80 (v1, v2 and v3).
- Joystick: Kempston, Sinclair, QAOP and Cursor layouts, with a stick, a D-pad or the on-screen Spectrum keyboard — and a wired or Bluetooth Xbox controller (left stick or D-pad moves, A or any face button or trigger fires).

Getting started
The emulator brings no boot ROM of its own. Open MENU, Boot ROMs, IMPORT and pick a 48 BASIC 48.rom (16 KB), or a 128's two 16 KB ROMs (or one 32 KB pair). The images are kept in IndexedDB on this device. MENU, Game, Load Tape or Snapshot loads a .tap, .tzx, .sna or .z80 file. MENU, Games library keeps a folder of games, and IMPORT SHIPPED GAMES adds the game that comes with the emulator.

Controls
- Joystick: drag the stick or D-pad; FIRE is the fire button; KEYBOARD shows the Spectrum keyboard.
- MENU: machine type, boot ROMs, tape controls, save states, joystick type, volume, scanlines, hide border, and Debug, DEBUG REPORT for a stutter or a tune that stops.
- PAUSE freezes the machine.
- Keyboard: in 48 BASIC a letter key is the keyword itself (X is CLEAR, P is PRINT, J is LOAD); 128 BASIC words are typed letter by letter. CAPS SHIFT and SYMBOL SHIFT latch.

Good to know
- No Sinclair ROM is included: import your own. ROMs, games, save states and settings stay on this device.
- The Windows build is not code-signed, so Windows SmartScreen may ask you to confirm before running it.
- The Windows app opens in a window of Edge, Chrome or Brave and serves its own files on 127.0.0.1; no internet is needed.
