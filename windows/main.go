// ZX Spectrum 48K / 128K on Windows: the app's own files, served on this
// machine and opened in a window of their own. The window is the browser's —
// Edge on every Windows 10 and 11, or Chrome, or Brave — with no address bar
// around the app, and the files are the ones kept beside this program, so the
// folder that comes out of the zip is the whole app: nothing is fetched from
// anywhere else, and no internet is needed.
//
// The program is what a Windows build on Game Jolt runs. Game Jolt takes the
// build as a .zip, with this program at the root of the zip, where its search
// for the executable looks, and the app's files beside it.
package main

import (
	"io"
	"net"
	"net/http"
	"os"
	"path"
	"path/filepath"
	"strconv"
	"strings"
	"sync/atomic"
	"time"
)

const (
	appTitle = "ZX Spectrum 48K / 128K"

	// The address is kept the same every time, so the boot ROMs, games and
	// save states kept in the window are there again when it opens: the
	// page keeps them under the origin it is opened at. The first port is
	// the one the window keeps, and the next few are tried when another
	// program has taken it.
	firstPort = 47821
	lastPort  = 47826

	// The reply a window of the emulator already open gives, so a second
	// window joins it on the same address: the library saved in one window
	// is the library in the other.
	pingPath  = "/__zxspectrum"
	pingReply = "zx-spectrum"

	// How long the files are still served when the page was handed to the
	// browser the machine already uses, which keeps no window of the
	// program's own to wait on: half an hour without a request, and the
	// program ends.
	quietIdle = 30 * time.Minute
)

func main() {
	os.Exit(run())
}

func run() int {
	root := appRoot()
	if !fileExists(filepath.Join(root, "index.html")) {
		say(appTitle, "ZX Spectrum 48K / 128K cannot find its own files beside this program.\n\nUnzip the whole folder first, then open ZX Spectrum Emulator.exe inside it.")
		return 1
	}

	// A window of the emulator is already open: it answers on its own port,
	// and this window is opened on that same address, so the library saved
	// there is the library it opens, and this program ends at once.
	for port := firstPort; port <= lastPort; port++ {
		base := "http://127.0.0.1:" + strconv.Itoa(port)
		if ours(base) {
			openWindow(base + "/")
			return 0
		}
	}

	ln := listen()
	if ln == nil {
		say(appTitle, "ZX Spectrum 48K / 128K could not open a port on this machine to serve its own files.\n\nAnother program is keeping every port it could use: close one and open ZX Spectrum 48K / 128K again.")
		return 1
	}
	defer ln.Close()

	var last atomic.Int64
	last.Store(time.Now().UnixNano())
	srv := &http.Server{Handler: touch(handler(root), &last)}
	go srv.Serve(ln)

	url := "http://" + ln.Addr().String() + "/"
	if wait := openWindow(url); wait != nil {
		wait() // until the app's window is closed
		srv.Close()
		return 0
	}

	// The browser the machine already uses was given the address, and it
	// keeps no window of the program's own to wait on: the files are served
	// until nothing has asked for one for half an hour.
	for {
		time.Sleep(15 * time.Second)
		if time.Since(time.Unix(0, last.Load())) > quietIdle {
			break
		}
	}
	srv.Close()
	return 0
}

// appRoot is the folder the app's files were unpacked into: the one this
// program is in, else the one it was started from.
func appRoot() string {
	exe, err := os.Executable()
	if err != nil {
		exe = ""
	}
	dir := filepath.Dir(exe)
	if exe != "" && fileExists(filepath.Join(dir, "index.html")) {
		return dir
	}
	if wd, err := os.Getwd(); err == nil && fileExists(filepath.Join(wd, "index.html")) {
		return wd
	}
	return dir
}

// listen takes the first of the app's ports that is free; a port of the
// system's own is taken when every one of them is kept by other programs.
func listen() net.Listener {
	for port := firstPort; port <= lastPort; port++ {
		if ln, err := net.Listen("tcp", "127.0.0.1:"+strconv.Itoa(port)); err == nil {
			return ln
		}
	}
	ln, _ := net.Listen("tcp", "127.0.0.1:0")
	return ln
}

// ours says whether the address is a window of the emulator already open:
// it gives the app's own reply where the app's own page would be.
func ours(base string) bool {
	client := &http.Client{Timeout: 600 * time.Millisecond}
	res, err := client.Get(base + pingPath)
	if err != nil {
		return false
	}
	defer res.Body.Close()
	reply, err := io.ReadAll(io.LimitReader(res.Body, 32))
	return err == nil && string(reply) == pingReply
}

// The kinds of file the app asks for, each with the type the browser is told
// it is: a script is read as a script only when it is told it is one, and a
// page only when it is told it is a page.
var kinds = map[string]string{
	".html":  "text/html; charset=utf-8",
	".js":    "text/javascript; charset=utf-8",
	".css":   "text/css; charset=utf-8",
	".json":  "application/json; charset=utf-8",
	".png":   "image/png",
	".gif":   "image/gif",
	".svg":   "image/svg+xml",
	".ico":   "image/x-icon",
	".txt":   "text/plain; charset=utf-8",
	".md":    "text/plain; charset=utf-8",
	".tap":   "application/octet-stream",
	".tzx":   "application/octet-stream",
	".sna":   "application/octet-stream",
	".z80":   "application/octet-stream",
	".wav":   "audio/wav",
	".mp3":   "audio/mpeg",
	".woff":  "font/woff",
	".woff2": "font/woff2",
}

// handler serves the app's own files from the folder it was unpacked into,
// and nothing outside it: every address is read as a path inside the folder,
// its steps up taken off before the file is looked for.
func handler(root string) http.Handler {
	root = filepath.Clean(root)
	mux := http.NewServeMux()
	mux.HandleFunc(pingPath, func(w http.ResponseWriter, r *http.Request) {
		_, _ = io.WriteString(w, pingReply)
	})
	mux.HandleFunc("/", func(w http.ResponseWriter, r *http.Request) {
		if r.Method != http.MethodGet && r.Method != http.MethodHead {
			http.Error(w, "Only reading is served here", http.StatusMethodNotAllowed)
			return
		}
		name := r.URL.Path
		if name == "/" {
			name = "/index.html"
		}
		// A backslash is a folder's own mark on Windows, and a step up out of
		// the folder is taken off the path before the file is looked for, so
		// nothing outside the app's folder is read.
		name = path.Clean("/" + strings.ReplaceAll(name, `\`, "/"))
		file := filepath.Join(root, filepath.FromSlash(name))
		if !inside(root, file) {
			http.NotFound(w, r)
			return
		}
		f, err := os.Open(file)
		if err != nil {
			http.NotFound(w, r)
			return
		}
		defer f.Close()
		info, err := f.Stat()
		if err != nil || info.IsDir() {
			http.NotFound(w, r)
			return
		}
		kind := kinds[strings.ToLower(filepath.Ext(file))]
		if kind == "" {
			kind = "application/octet-stream"
		}
		w.Header().Set("Content-Type", kind)
		w.Header().Set("X-Content-Type-Options", "nosniff")
		http.ServeContent(w, r, info.Name(), info.ModTime(), f)
	})
	return mux
}

// inside says whether the file is in the app's folder.
func inside(root, file string) bool {
	return file == root || strings.HasPrefix(file, root+string(os.PathSeparator))
}

// touch says when a file was last asked for, so the program can end once the
// page it serves has been closed.
func touch(next http.Handler, last *atomic.Int64) http.Handler {
	return http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		last.Store(time.Now().UnixNano())
		next.ServeHTTP(w, r)
	})
}

func fileExists(name string) bool {
	info, err := os.Stat(name)
	return err == nil && !info.IsDir()
}
