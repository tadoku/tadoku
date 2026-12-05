# Raw Valkey client

`Open` returns the application-owned `valkey-go` client; callers issue commands
with their request context. `client.go` defines which URL options are accepted.

The configured timeout bounds each connection attempt and handshake; an
unresponsive established pipeline is detected after about twice that value.
The caller's context sets the operation deadline, and blocking commands need an
explicit one. During a lazy connect or reconnect, cancellation takes effect
only when the caller's deadline or the Valkey timeout closes the socket, and
concurrent callers waiting on that setup share the bound. `Client.Close` can
wait up to one second per blackholed connection.
