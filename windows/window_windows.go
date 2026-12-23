//go:build windows

// Windows: the window the app opens in is made by Edge, Chrome or Brave, and
// a message the program has to give is shown on the screen itself, since the
// program has no console window to write on.
package main

import (
	"os"
	"os/exec"
	"path/filepath"
	"syscall"
	"unsafe"
)

// The browsers that make the app's window, in the order they are tried: each
// runs a page with no address bar around it, and the first one installed
// makes the window. Edge comes first, on every Windows 10 and 11; Chrome and
// Brave are tried when Edge is missing, and a machine with none of them is
// handed the address in the browser it already uses.
var browsers = []struct{ rel, key string }{
	{`Microsoft\Edge\Application\msedge.exe`, "edge"},
	{`Google\Chrome\Application\chrome.exe`, "chrome"},
	{`BraveSoftware\Brave-Browser\Application\brave.exe`, "brave"},
}

// openWindow opens the app in a window of its own, and gives back a wait that
// returns when the window has been closed: the files are served until then. A
// machine with no browser that makes such a window is handed the address in
// the browser it already uses, whose window is none of this program's to wait
// on, so nil is given back.
func openWindow(url string) func() {
	exe, key := findBrowser()
	if exe == "" {
		openDefault(url)
		return nil
	}
	// The window keeps a profile of its own, under the app's name, so it runs
	// beside the browser the user has open, and the ROMs and games saved in
	// it are kept apart from the sites in the browser's own profile.
	profile := filepath.Join(profileDir(), key)
	if err := os.MkdirAll(profile, 0o755); err != nil {
		openDefault(url)
		return nil
	}
	cmd := exec.Command(exe, browserArgs(url, profile)...)
	if err := cmd.Start(); err != nil {
		openDefault(url)
		return nil
	}
	return func() { _ = cmd.Wait() }
}

// browserArgs are the arguments that make a window of the app: the page in a
// window with no tabs and no address bar, the window's own profile, a size
// that fits a laptop's screen, and the questions of a first run left unasked.
func browserArgs(url, profile string) []string {
	return []string{
		"--app=" + url,
		"--user-data-dir=" + profile,
		"--window-size=940,720",
		"--no-first-run",
		"--no-default-browser-check",
		"--disable-sync",
		"--disable-background-mode",
	}
}

// findBrowser is the first browser installed on the machine that makes the
// app's window, with the name of the profile it keeps.
func findBrowser() (string, string) {
	places := []string{
		os.Getenv("LocalAppData"),
		os.Getenv("ProgramFiles"),
		// A 32-bit program on a 64-bit Windows sees ProgramFiles as the
		// 32-bit folder: the 64-bit one is named by ProgramW6432.
		os.Getenv("ProgramW6432"),
		os.Getenv("ProgramFiles(x86)"),
	}
	for _, browser := range browsers {
		for _, place := range places {
			if place == "" {
				continue
			}
			exe := filepath.Join(place, browser.rel)
			if fileExists(exe) {
				return exe, browser.key
			}
		}
	}
	return "", ""
}

// profileDir is where the window's profile, its settings and the ROMs and
// games saved in it are kept from one run to the next: the app's own folder
// in the machine's local settings, %LocalAppData%\ZX Spectrum Emulator.
func profileDir() string {
	dir, err := os.UserCacheDir()
	if err != nil || dir == "" {
		dir = os.TempDir()
	}
	return filepath.Join(dir, "ZX Spectrum Emulator")
}

// openDefault hands the address to the browser the machine already uses: the
// page opens in a tab of its own, with the app's files served beside it.
func openDefault(url string) {
	_ = exec.Command("rundll32", "url.dll,FileProtocolHandler", url).Start()
}

var messageBoxW = syscall.NewLazyDLL("user32.dll").NewProc("MessageBoxW")

// say puts a message on the screen itself, so what went wrong is read before
// the program ends.
func say(title, text string) {
	titleText, err := syscall.UTF16PtrFromString(title)
	if err != nil {
		return
	}
	messageText, err := syscall.UTF16PtrFromString(text)
	if err != nil {
		return
	}
	const iconInformation = 0x40
	const setForeground = 0x10000
	_, _, _ = messageBoxW.Call(0,
		uintptr(unsafe.Pointer(messageText)),
		uintptr(unsafe.Pointer(titleText)),
		iconInformation|setForeground)
}
