package testvalkey

import (
	"errors"
	"net/url"
	"os"
)

func URL() (string, error) {
	raw := os.Getenv("TADOKU_TEST_VALKEY_URL")
	u, err := url.Parse(raw)
	if err != nil || u == nil {
		return "", errors.New("TADOKU_TEST_VALKEY_URL must be a disposable loopback Valkey URL " +
			"(start the test services with: eval \"$(tools/test-services.sh up)\")")
	}
	if u.Scheme != "redis" ||
		(u.Hostname() != "localhost" && u.Hostname() != "127.0.0.1") ||
		u.Port() == "" ||
		u.User != nil ||
		u.Path != "" ||
		u.RawPath != "" ||
		u.Opaque != "" ||
		u.RawQuery != "" ||
		u.Fragment != "" {
		return "", errors.New("TADOKU_TEST_VALKEY_URL must use redis:// on loopback with an explicit port and no credentials, path, query or fragment")
	}
	return raw, nil
}
