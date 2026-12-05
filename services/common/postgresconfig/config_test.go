package postgresconfig

import (
	"bytes"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"io"
	"log/slog"
	"net/url"
	"strings"
	"testing"
)

func setIndividual(t *testing.T) {
	t.Helper()
	t.Setenv("TEST_HOST", "2001:db8::1")
	t.Setenv("TEST_DATABASE", "tadoku")
	t.Setenv("TEST_USER", "user@name")
	t.Setenv("TEST_PASSWORD", "sentinel:/?#[]@!$&'()*+,;=")
	t.Setenv("TEST_SSLMODE", "verify-full")
}

func TestLoadIndividualAndURL(t *testing.T) {
	setIndividual(t)
	cfg, err := Load("TEST", "TEST_URL")
	if err != nil {
		t.Fatalf("Load() error = %v, want nil", err)
	}
	if cfg.Port != uint16(5432) {
		t.Errorf("cfg.Port = %v, want %v", cfg.Port, uint16(5432))
	}
	parsed, err := url.Parse(cfg.URL().Reveal())
	if err != nil {
		t.Fatalf("url.Parse() error = %v, want nil", err)
	}
	if got := parsed.Hostname(); got != "2001:db8::1" {
		t.Errorf("parsed.Hostname() = %q, want %q", got, "2001:db8::1")
	}
	password, ok := parsed.User.Password()
	if !ok {
		t.Error("parsed.User.Password() ok = false, want true")
	}
	if want := "sentinel:/?#[]@!$&'()*+,;="; password != want {
		t.Errorf("password = %q, want %q", password, want)
	}
	if got := parsed.Query().Get("application_name"); got != "" {
		t.Errorf("parsed.Query().Get(\"application_name\") = %q, want empty", got)
	}
	if got := fmt.Sprint(cfg); strings.Contains(got, "sentinel") {
		t.Errorf("fmt.Sprint(cfg) = %q, want not containing %q", got, "sentinel")
	}
}

func TestWithApplicationNameLabelsConnections(t *testing.T) {
	setIndividual(t)
	cfg, err := Load("TEST", "TEST_URL")
	if err != nil {
		t.Fatalf("Load() error = %v, want nil", err)
	}

	labeled := cfg.WithApplicationName(" tadoku-api ")
	if cfg.ApplicationName != "" {
		t.Errorf("cfg.ApplicationName = %q, want empty", cfg.ApplicationName)
	}
	if labeled.ApplicationName != "tadoku-api" {
		t.Errorf("labeled.ApplicationName = %q, want %q", labeled.ApplicationName, "tadoku-api")
	}
	if got := labeled.URL().Reveal(); !strings.Contains(got, "application_name=tadoku-api") {
		t.Errorf("labeled.URL().Reveal() = %q, want containing %q", got, "application_name=tadoku-api")
	}
	if got := cfg.URL().Reveal(); strings.Contains(got, "application_name=") {
		t.Errorf("cfg.URL().Reveal() = %q, want not containing %q", got, "application_name=")
	}

	parsed, err := url.Parse(labeled.URL().Reveal())
	if err != nil {
		t.Fatalf("url.Parse() error = %v, want nil", err)
	}
	if got := parsed.Query().Get("application_name"); got != "tadoku-api" {
		t.Errorf("parsed.Query().Get(\"application_name\") = %q, want %q", got, "tadoku-api")
	}
}

func TestLoadRejectsPartialMixedAndInvalid(t *testing.T) {
	t.Run("partial", func(t *testing.T) {
		t.Setenv("TEST_HOST", "db")
		_, err := Load("TEST", "TEST_URL")
		if err == nil || !strings.Contains(err.Error(), "missing postgres configuration") {
			t.Errorf("Load() error = %v, want containing %q", err, "missing postgres configuration")
		}
	})
	t.Run("mixed", func(t *testing.T) {
		setIndividual(t)
		t.Setenv("TEST_URL", "postgres://legacy")
		_, err := Load("TEST", "TEST_URL")
		if err == nil || !strings.Contains(err.Error(), "no longer supported") {
			t.Errorf("Load() error = %v, want containing %q", err, "no longer supported")
		}
	})
	t.Run("port", func(t *testing.T) {
		setIndividual(t)
		t.Setenv("TEST_PORT", "65536")
		_, err := Load("TEST", "TEST_URL")
		if err == nil || !strings.Contains(err.Error(), "between 1 and 65535") {
			t.Errorf("Load() error = %v, want containing %q", err, "between 1 and 65535")
		}
	})
	t.Run("sslmode", func(t *testing.T) {
		setIndividual(t)
		t.Setenv("TEST_SSLMODE", "surprise")
		_, err := Load("TEST", "TEST_URL")
		if err == nil || !strings.Contains(err.Error(), "SSLMODE is invalid") {
			t.Errorf("Load() error = %v, want containing %q", err, "SSLMODE is invalid")
		}
	})
}

func TestSecretDecode(t *testing.T) {
	const sentinel = "envconfig-sentinel"
	var secret Secret
	if err := secret.Decode(sentinel); err != nil {
		t.Fatal(err)
	}
	if got := secret.Reveal(); got != sentinel {
		t.Errorf("Reveal() = %q, want %q", got, sentinel)
	}
	if out := fmt.Sprintf("%v", secret); strings.Contains(out, sentinel) || !strings.Contains(out, "[REDACTED]") {
		t.Errorf("formatted secret = %q", out)
	}
}

func TestSecretsAreRedactedWhenFormattedOrLogged(t *testing.T) {
	const sentinel = "sentinel-password"
	setIndividual(t)
	t.Setenv("TEST_PASSWORD", sentinel)
	cfg, err := Load("TEST", "TEST_URL")
	if err != nil {
		t.Fatal(err)
	}
	exposes := func(output string) bool {
		return strings.Contains(output, sentinel) || strings.Contains(output, hex.EncodeToString([]byte(sentinel)))
	}

	values := []struct {
		name  string
		value any
	}{{"config", cfg}, {"password", cfg.Password}, {"dsn", cfg.URL()}}
	for _, value := range values {
		for _, verb := range []string{"%v", "%+v", "%#v", "%s", "%q", "%x", "%d"} {
			if output := fmt.Sprintf(verb, value.value); exposes(output) {
				t.Errorf("%s formatted with %s exposed the secret: %s", value.name, verb, output)
			}
		}
		encoded, err := json.Marshal(value.value)
		if err != nil {
			t.Fatal(err)
		}
		if exposes(string(encoded)) {
			t.Errorf("%s marshaled to JSON exposed the secret: %s", value.name, encoded)
		}
		for _, handler := range []func(io.Writer) slog.Handler{
			func(w io.Writer) slog.Handler { return slog.NewTextHandler(w, nil) },
			func(w io.Writer) slog.Handler { return slog.NewJSONHandler(w, nil) },
		} {
			var logs bytes.Buffer
			slog.New(handler(&logs)).Info("postgres", value.name, value.value)
			if exposes(logs.String()) {
				t.Errorf("%s logged exposed the secret: %s", value.name, logs.String())
			}
		}
	}
}

func TestLegacyIsRejected(t *testing.T) {
	const legacy = "postgres://user:sentinel-secret@db/database?sslmode=require"
	t.Setenv("TEST_URL", legacy)
	_, err := Load("TEST", "TEST_URL")
	if err == nil || !strings.Contains(err.Error(), "no longer supported") {
		t.Errorf("Load() error = %v, want containing %q", err, "no longer supported")
	}
}
