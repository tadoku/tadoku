package main

import (
	"os"
	"syscall"
	"unsafe"
)

// stdoutIsTerminal reports whether stdout is a terminal outside CI, so a created token is never written to CI, a
// file, a pipe or a null device.
func stdoutIsTerminal() bool {
	var termios syscall.Termios
	_, _, errno := syscall.Syscall(
		syscall.SYS_IOCTL, os.Stdout.Fd(), syscall.TCGETS, uintptr(unsafe.Pointer(&termios)),
	)
	return errno == 0 && os.Getenv("CI") == ""
}
