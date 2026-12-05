//go:build !linux

package main

// stdoutIsTerminal refuses token creation outside Linux, where tadoku-tenant runs in the cluster.
func stdoutIsTerminal() bool {
	return false
}
