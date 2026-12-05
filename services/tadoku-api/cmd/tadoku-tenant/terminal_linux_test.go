package main

import (
	"fmt"
	"os"
	"syscall"
	"testing"
	"unsafe"
)

func TestStdoutIsTerminalAcceptsOnlyAPseudoTerminalOutsideCI(t *testing.T) {
	previous := os.Stdout
	t.Cleanup(func() { os.Stdout = previous })
	os.Stdout = openPseudoTerminal(t)

	t.Setenv("CI", "")
	if !stdoutIsTerminal() {
		t.Error("stdout on a pseudo-terminal outside CI: refused, want a terminal")
	}
	t.Setenv("CI", "true")
	if stdoutIsTerminal() {
		t.Error("stdout on a pseudo-terminal in CI: accepted, want refused")
	}
}

func openPseudoTerminal(t *testing.T) *os.File {
	t.Helper()
	controller, err := os.OpenFile("/dev/ptmx", os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = controller.Close() })

	var unlock int32
	var number uint32
	for _, request := range []struct {
		code uintptr
		arg  unsafe.Pointer
	}{{syscall.TIOCSPTLCK, unsafe.Pointer(&unlock)}, {syscall.TIOCGPTN, unsafe.Pointer(&number)}} {
		_, _, errno := syscall.Syscall(syscall.SYS_IOCTL, controller.Fd(), request.code, uintptr(request.arg))
		if errno != 0 {
			t.Fatal(errno)
		}
	}

	terminal, err := os.OpenFile(fmt.Sprintf("/dev/pts/%d", number), os.O_RDWR|syscall.O_NOCTTY, 0)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() { _ = terminal.Close() })
	return terminal
}
