//go:build !windows

package main

// The rest of the launcher runs anywhere, and the tests run here: only the
// window the app opens in, and the message it shows, belong to Windows.
func openWindow(url string) func() { return nil }

func say(title, text string) {}
