package main

import (
	"strings"
	"testing"
)

func TestLoadConfigRejectsMalformedValkeyURL(t *testing.T) {
	t.Setenv("API_SCORING_ENGINE_ENABLED", "false")
	t.Setenv("API_JWKS", "http://jwks.test")
	t.Setenv("API_OATHKEEPER_AUTHZ_TOKEN", "callback-token")
	for key, value := range map[string]string{
		"HOST": "localhost", "DATABASE": "tadoku", "USER": "tadoku", "PASSWORD": "synthetic", "SSLMODE": "disable",
	} {
		t.Setenv("API_POSTGRES_"+key, value)
	}

	for _, test := range []struct {
		name   string
		rawURL string
	}{
		{name: "multiple addresses", rawURL: "redis://127.0.0.1:6379?addr=127.0.0.1:6380"},
		{name: "sentinel", rawURL: "redis://127.0.0.1:6379?master_set=main"},
		{name: "Unix socket", rawURL: "unix:///tmp/valkey.sock"},
		{name: "malformed secret", rawURL: "redis://user:do-not-log-%zz@127.0.0.1:6379"},
		{name: "negative database", rawURL: "redis://127.0.0.1:6379/-1"},
		{name: "unparsable", rawURL: "not-a-url"},
	} {
		t.Run(test.name, func(t *testing.T) {
			t.Setenv("API_VALKEY_URL", test.rawURL)

			_, err := loadConfig()

			if err == nil || !strings.Contains(err.Error(), "API_VALKEY_URL") {
				t.Errorf("API_VALKEY_URL=%q error=%v, want rejection naming API_VALKEY_URL", test.rawURL, err)
			}
			if err != nil && strings.Contains(err.Error(), "do-not-log") {
				t.Errorf("error exposed credentials: %v", err)
			}
		})
	}

	for _, rawURL := range []string{
		"redis://valkey:6379",
		"valkeys://user:secret@valkey.test:6380/3?client_name=custom&dial_timeout=9s&write_timeout=8s&max_retries=10",
	} {
		t.Run("valid "+rawURL, func(t *testing.T) {
			t.Setenv("API_VALKEY_URL", rawURL)

			cfg, err := loadConfig()

			if err != nil {
				t.Fatalf("valid API_VALKEY_URL=%q: %v", rawURL, err)
			}
			if cfg.ValkeyURL != rawURL {
				t.Errorf("ValkeyURL=%q, want %q", cfg.ValkeyURL, rawURL)
			}
		})
	}
}
