# Game Jolt publishing

The emulator's Game Jolt page is at <https://gamejolt.com/games/zx-spectrum-emulator/1135231> (Early Access, All Ages). The repository is wired to build a browser build and a downloadable Windows zip and upload both to Game Jolt from GitHub Actions.

## Game Jolt page

| Item | Value |
| --- | --- |
| Game page | <https://gamejolt.com/games/zx-spectrum-emulator/1135231> (game ID `1135231`) |
| Package | ZX Spectrum Emulator (`1169206`), free, primary |
| Maturity | All Ages |
| Thumbnail | uploaded (1280×720 PNG) on the Design tab |
| Website link | <https://christopherstones57-tech.github.io/ZX-Spectrum-Emulator/> |
| Repository | <https://github.com/christopherstones57-tech/ZX-Spectrum-Emulator> |
| Browser build | `ZX-Spectrum-Emulator-browser.zip`, uploaded as a Browser **HTML** build |
| Windows download | `ZX-Spectrum-Emulator-Windows.zip`, with `ZX Spectrum Emulator.exe` at the root, uploaded as a downloadable build |
| Repository secret still needed | `GJPUSH_TOKEN` (see below) |

The game page, package, thumbnail and maturity rating are created; the page is still a draft. The remaining Game Jolt dashboard fields are optional artwork (a 1280×320 Game Header and in-context screenshots on the Design tab) and **Publish** on the manage page once the first release is uploaded. The build cards also need their platform fields: the browser build uses **Width `1000`** and **Height `750`**; the Windows zip's card needs **Windows** and **Windows 64-bit** ticked (the ZIP is portable, so **Is Installer?** stays off) with launch option **`ZX Spectrum Emulator.exe`**.

## What the workflow does

`.github/workflows/gamejolt.yml` runs on every push to `main` that touches the app, the launcher or the workflow, and on **Actions → Publish to Game Jolt → Run workflow**. It has three jobs:

- **windows** (windows-latest) — runs the launcher tests in `windows/`, builds `ZXSpectrum.exe` from `windows/` with Go (`GOOS=windows GOARCH=amd64`, no console window), checks that it starts with the `MZ` program header, and attaches it to the run as the `zx-spectrum-windows-exe` artifact.
- **publish** (ubuntu, after **windows**) — packs the app's own files listed in `scripts/gamejolt-files.txt` twice:
  - `ZX-Spectrum-Emulator-browser.zip`: `index.html`, its scripts, its stylesheet and the icons, with `index.html` at the root. This is the build Game Jolt plays in the page.
  - `ZX-Spectrum-Emulator-Windows.zip`: the same files plus `ZX Spectrum Emulator.exe` at the root, stored whole. This is the download Windows players unzip and run.
  - It checks that `index.html` is at the root of the browser zip and `ZX Spectrum Emulator.exe` is at the root of the Windows zip, writes `SHA256SUMS.txt`, and attaches the two zips and the checksums to the run as the `gamejolt-browser-build`, `gamejolt-windows-build` and `gamejolt-checksums` artifacts.
- **upload** (ubuntu, after both) — when `GJPUSH_TOKEN` is set, downloads the two zips and uploads both to the same Game Jolt release with Game Jolt's official [GJPush](https://github.com/gamejolt/cli) CLI. The browser zip goes first with `--browser` (creating the release); the Windows zip follows without `--browser`, which is GJPush's downloadable build mode. The release version is `0.1.<run number>` automatically, or the `release` input given when the workflow is run by hand. Without the secret the job stays green and prints a notice, and the zips remain attached to the run.

## Repository secret

Add **GJPUSH_TOKEN** at <https://github.com/christopherstones57-tech/ZX-Spectrum-Emulator/settings/secrets/actions>:

| Secret | Value | Notes |
| --- | --- | --- |
| `GJPUSH_TOKEN` | GJPush service API token | required for automatic uploads |
| `GAMEJOLT_GAME_ID` | `1135231` | optional: the workflow already defaults to this game ID |
| `GAMEJOLT_PACKAGE_ID` | `1169206` | optional: the workflow already defaults to this package ID |

GJPush is Game Jolt's experimental upload CLI. Its token is handed out by Game Jolt (yariv@gamejolt.com); a normal Game Jolt API key is not the same thing. Tokens are requested with the Game Jolt profile and game page links — for this game, <https://gamejolt.com/@Stonky73> and <https://gamejolt.com/games/zx-spectrum-emulator/1135231>. When the token arrives, paste it into the `GJPUSH_TOKEN` secret. The next push to `main`, or **Run workflow**, uploads both builds automatically.

## What GJPush can and cannot set

GJPush uploads the browser zip as a browser build and the Windows zip as a downloadable build; it does not set a build's platform ticks or its HTML embed size. After an automatic upload, open the release edit tab in the Game Jolt dashboard once:

- On the browser build card set **Width `1000`** and **Height `750`**, so the build reads `HTMLActive` instead of `HTMLIncomplete`.
- On the Windows zip card tick **Windows** and **Windows 64-bit** if it reads `DownloadableIncomplete` (leave **Is Installer?** off), and click **Save Release**.
- If Game Jolt asks for the executable or launch option, enter **`ZX Spectrum Emulator.exe`**.

These fields are stored per build on Game Jolt's side; future uploads still run automatically from GitHub.

## Manual upload fallback

Every run of the workflow attaches the browser zip, the Windows zip and `SHA256SUMS.txt` to the run under **Actions → Publish to Game Jolt → latest run → Artifacts**. If the token is not set or an upload fails, download `gamejolt-browser-build` and `gamejolt-windows-build` there and upload them from the package's release edit tab at <https://gamejolt.com/dashboard/games/1135231/packages/1169206>:

1. Create or edit the release, then use **Upload Browser Build** for `ZX-Spectrum-Emulator-browser.zip` and fill in **Width `1000`**, **Height `750`**.
2. Use **Upload Downloadable Build** for `ZX-Spectrum-Emulator-Windows.zip`, tick **Windows** and **Windows 64-bit**, and enter **`ZX Spectrum Emulator.exe`** as the launch option.
3. Click **Save Release** / **Publish Release**, and publish the game page itself from the manage page once the thumbnail and details are filled in.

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
- Joystick: Kempston, Sinclair, QAOP and Cursor layouts, with a stick, a D-pad or the on-screen Spectrum keyboard.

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
