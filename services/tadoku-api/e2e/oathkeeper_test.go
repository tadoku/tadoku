package e2e_test

import (
	"bytes"
	"errors"
	"fmt"
	"net/http"
	"os"
	"os/exec"
	"strings"
	"testing"
	"time"
)

func startOathkeeper(t *testing.T, binary, configPath, apiURL string, cookie *string) error {
	t.Helper()
	command := exec.CommandContext(
		t.Context(), binary, "serve", "--sqa-opt-out", "--config", configPath,
	)

	command.Env = []string{
		"PATH=" + os.Getenv("PATH"),
		"GOMAXPROCS=2",
		`AUTHENTICATORS_COOKIE_SESSION_CONFIG_ADDITIONAL_HEADERS={"Authorization":"Bearer ` + callbackToken + `"}`,
		`AUTHENTICATORS_BEARER_TOKEN_CONFIG_ADDITIONAL_HEADERS={"X-Callback-Authorization":"Bearer ` +
			callbackToken + `"}`,
	}

	logs := new(bytes.Buffer)
	command.Stdout = logs
	command.Stderr = logs
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}

	done := make(chan struct{})
	go func() { _ = command.Wait(); close(done) }()

	t.Cleanup(func() {
		command.Process.Signal(os.Interrupt)

		select {
		case <-done:
		case <-time.After(3 * time.Second):
			command.Process.Kill()
			<-done
		}

		if strings.Contains(logs.String(), "tdk_at_") || strings.Contains(logs.String(), "tdk_oat_") ||
			strings.Contains(logs.String(), "tdk_ort_") || strings.Contains(logs.String(), "tdk_secret_") ||
			(*cookie != "" && strings.Contains(logs.String(), *cookie)) ||
			strings.Contains(logs.String(), callbackToken) {
			t.Error("Oathkeeper logs exposed token or session cookie material")
		}
	})

	client := &http.Client{Timeout: time.Second}
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		response, err := client.Get(apiURL + "/health/ready")
		if err == nil {
			response.Body.Close()
			if response.StatusCode == 200 {
				return nil
			}
		}

		select {
		case <-done:
			return fmt.Errorf("Oathkeeper exited before ready: %s", logs.String())
		default:
		}

		time.Sleep(25 * time.Millisecond)
	}

	return errors.New("Oathkeeper readiness timed out")
}
