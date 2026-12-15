package valkey

import (
	"context"
	"crypto/tls"
	"errors"
	"fmt"
	"net"
	"sync"
	"time"

	valkeygo "github.com/valkey-io/valkey-go"
)

// Open may return a non-nil client with an error; close it because it can reconnect.
func Open(ctx context.Context, rawURL string, timeout time.Duration) (valkeygo.Client, error) {
	option, err := clientOption(rawURL, timeout)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, fmt.Errorf("open valkey: %w", err)
	}

	var mu sync.Mutex
	initializing := true
	var initialConnection net.Conn
	stopClose := context.AfterFunc(ctx, func() {
		mu.Lock()
		defer mu.Unlock()
		if initializing && initialConnection != nil {
			_ = initialConnection.Close()
		}
	})
	option.DialCtxFn = func(dialContext context.Context, address string, dialer *net.Dialer, tlsConfig *tls.Config) (net.Conn, error) {
		mu.Lock()
		initial := initializing
		mu.Unlock()
		if initial {
			dialContext = ctx
		}

		var connection net.Conn
		var dialErr error
		if tlsConfig != nil {
			connection, dialErr = (&tls.Dialer{NetDialer: dialer, Config: tlsConfig}).DialContext(dialContext, "tcp", address)
		} else {
			connection, dialErr = dialer.DialContext(dialContext, "tcp", address)
		}
		if dialErr != nil {
			return nil, dialErr
		}
		if initial {
			return retainOrDiscardInitial(&mu, &initializing, &initialConnection, ctx, connection)
		}
		return connection, nil
	}

	client, err := valkeygo.NewClient(option)
	mu.Lock()
	initializing = false
	initialConnection = nil
	mu.Unlock()
	stopClose()

	if ctxErr := ctx.Err(); ctxErr != nil {
		if client != nil {
			client.Close()
		}
		return nil, fmt.Errorf("open valkey: %w", ctxErr)
	}
	if err != nil {
		return client, fmt.Errorf("open valkey: %w", err)
	}
	return client, nil
}

func retainOrDiscardInitial(
	mu *sync.Mutex,
	initializing *bool,
	initialConnection *net.Conn,
	ctx context.Context,
	connection net.Conn,
) (net.Conn, error) {
	mu.Lock()
	defer mu.Unlock()
	if *initializing && ctx.Err() == nil {
		*initialConnection = connection
		return connection, nil
	}
	_ = connection.Close()
	return nil, ctx.Err()
}

// ValidateURL reports whether rawURL is a supported standalone Valkey TCP URL.
func ValidateURL(rawURL string) error {
	_, err := parseURL(rawURL)
	return err
}

func parseURL(rawURL string) (valkeygo.ClientOption, error) {
	option, err := valkeygo.ParseURL(rawURL)
	if err != nil {
		return valkeygo.ClientOption{}, errors.New("invalid valkey URL")
	}
	if len(option.InitAddress) != 1 || option.Sentinel.MasterSet != "" {
		return valkeygo.ClientOption{}, errors.New("valkey URL must configure one standalone address")
	}
	if option.DialCtxFn != nil {
		return valkeygo.ClientOption{}, errors.New("valkey URL must use TCP")
	}
	if option.SelectDB < 0 {
		return valkeygo.ClientOption{}, errors.New("valkey URL database must not be negative")
	}
	return option, nil
}

func clientOption(rawURL string, timeout time.Duration) (valkeygo.ClientOption, error) {
	if timeout <= 0 {
		return valkeygo.ClientOption{}, errors.New("valkey timeout must be positive")
	}
	option, err := parseURL(rawURL)
	if err != nil {
		return valkeygo.ClientOption{}, err
	}

	option.Dialer.Timeout = timeout
	option.Dialer.KeepAlive = timeout
	option.ConnWriteTimeout = timeout
	option.ForceSingleClient = true
	option.DisableRetry = true
	option.AlwaysPipelining = true
	return option, nil
}
