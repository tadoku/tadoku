package e2e_test

import (
	"context"
	"fmt"
	"net"
	"net/http"
	"os/exec"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	"github.com/bazelbuild/rules_go/go/runfiles"
	"github.com/golang-jwt/jwt/v4"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testvalkey"
)

const registrationLimitOff = "API_IDENTITY_REGISTRATION_LIMIT_DISABLED=true"

// apiCommand is the tadoku-api binary with only the variables every deployment must set, plus extra.
func apiCommand(ctx context.Context, t *testing.T, extra ...string) *exec.Cmd {
	t.Helper()
	binary, err := runfiles.Rlocation("tadoku/services/tadoku-api/cmd/tadoku-api/tadoku-api_/tadoku-api")
	if err != nil {
		t.Fatal(err)
	}
	valkeyURL, err := testvalkey.URL()
	if err != nil {
		t.Fatal(err)
	}

	database := api.db.AppPool.Config().ConnConfig
	command := exec.CommandContext(ctx, binary)
	command.Env = append([]string{
		"API_JWKS=" + authenticationJWKS.URL,
		"API_OATHKEEPER_AUTHZ_TOKEN=" + callbackToken,
		"API_IDENTITY_TRUSTED_PROXY_CIDRS=192.0.2.0/24",
		fmt.Sprintf("API_VALKEY_URL=%s/%d", valkeyURL, leaderboardValkey.database),
		"API_POSTGRES_HOST=" + database.Host,
		fmt.Sprintf("API_POSTGRES_PORT=%d", database.Port),
		"API_POSTGRES_DATABASE=" + database.Database,
		"API_POSTGRES_USER=" + database.User,
		"API_POSTGRES_PASSWORD=" + database.Password,
		"API_POSTGRES_SSLMODE=disable",
	}, extra...)
	return command
}

// startAPI runs tadoku-api until the test ends and returns its base URL once it is ready.
func startAPI(t *testing.T, extra ...string) string {
	t.Helper()
	return startServiceBinary(t, apiCommand(t.Context(), t, extra...), "API")
}

func serviceAddresses(t *testing.T) [2]string {
	t.Helper()
	var addresses [2]string
	for i := range addresses {
		listener, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		defer listener.Close()
		addresses[i] = listener.Addr().String()
	}
	return addresses
}

type serviceLogs struct {
	output         strings.Builder
	startedMessage string
	started        atomic.Bool
}

func (l *serviceLogs) Write(p []byte) (int, error) {
	n, err := l.output.Write(p)
	if !l.started.Load() && strings.Contains(l.output.String(), l.startedMessage) {
		l.started.Store(true)
	}
	return n, err
}

func startServiceBinary(t *testing.T, spec *exec.Cmd, prefix string) string {
	t.Helper()
	port := func(address string) string { return address[strings.LastIndex(address, ":")+1:] }
	client := &http.Client{Timeout: time.Second}

attempts:
	for retries := 0; ; retries++ {
		addresses := serviceAddresses(t)
		command := exec.CommandContext(t.Context(), spec.Path, spec.Args[1:]...)
		command.Env = append(spec.Env, prefix+"_PORT="+port(addresses[0]), prefix+"_METRICS_PORT="+port(addresses[1]))
		logs := &serviceLogs{startedMessage: "tadoku-" + strings.ToLower(prefix) + " started"}
		command.Stdout, command.Stderr = logs, logs
		if err := command.Start(); err != nil {
			t.Fatal(err)
		}
		done := make(chan struct{})
		go func() { _ = command.Wait(); close(done) }()
		t.Cleanup(func() {
			_ = command.Process.Kill()
			<-done
			if t.Failed() {
				t.Logf("%s: %s", prefix, logs.output.String())
			}
		})

		base := "http://" + addresses[0]
		for deadline := time.Now().Add(20 * time.Second); time.Now().Before(deadline); {
			select {
			case <-done:
				if retries < 3 && strings.Contains(logs.output.String(), "bind: address already in use") {
					continue attempts
				}
				t.Fatalf("%s exited before readiness: %s", prefix, command.ProcessState)
			case <-time.After(25 * time.Millisecond):
			}
			if !logs.started.Load() {
				continue
			}
			response, err := client.Get(base + "/readyz")
			if err != nil {
				continue
			}
			response.Body.Close()
			if response.StatusCode == http.StatusOK {
				return base
			}
		}
		t.Fatalf("%s did not become ready", prefix)
	}
}

func TestRegistrationLimitSettingLiftsOnlyTheRegistrationLimit(t *testing.T) {
	t.Parallel()
	s := newIdentityScenario(t)
	key := s.tenant(t, "identity-a").Key()

	// Test safety: the binary verifies tokens against the real clock, not the fixture's.
	claims, err := castClaimsFor(key.String(), guest)
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	claims.IssuedAt, claims.NotBefore = jwt.NewNumericDate(now), jwt.NewNumericDate(now.Add(-time.Minute))
	claims.ExpiresAt = jwt.NewNumericDate(now.Add(10 * time.Minute))
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	token.Header["kid"] = scenarioSigner.kid
	signed, err := token.SignedString(scenarioSigner.key)
	if err != nil {
		t.Fatal(err)
	}

	post := func(base, path, body string, want int) error {
		request, err := http.NewRequestWithContext(t.Context(), "POST", base+path, strings.NewReader(body))
		if err != nil {
			return err
		}
		request.Header.Set("Authorization", "Bearer "+signed)
		request.Header.Set("Content-Type", "application/json")
		request.Header.Set("Origin", "https://tadoku.lab")
		response, err := http.DefaultClient.Do(request)
		if err != nil {
			return err
		}
		response.Body.Close()
		if response.StatusCode != want {
			return fmt.Errorf("POST %s = %d, want %d", path, response.StatusCode, want)
		}
		return nil
	}
	account := 0
	register := func(base string, want int) {
		t.Helper()
		account++
		body := `{"email":"setting%d@example.test","display_name":"Setting Reader","password":"Independent-653!"}`
		if err := post(base, "/identity/registration", fmt.Sprintf(body, account), want); err != nil {
			t.Fatal(err)
		}
	}

	branch := []string{"API_PRODUCTION=false", "API_BRANCH=" + key.String()}
	limited := startAPI(t, branch...)
	for range registrationAdmissionBudget {
		register(limited, http.StatusCreated)
	}
	register(limited, http.StatusTooManyRequests)

	unlimited := startAPI(t, append(branch, registrationLimitOff)...)
	// Test safety: login uses an existing account and a separate budget from registration.
	var logins sync.WaitGroup
	logins.Go(func() {
		wrongPassword := `{"email":"setting1@example.test","password":"wrong-password"}`
		for range 10 {
			if err := post(unlimited, "/identity/login", wrongPassword, http.StatusUnauthorized); err != nil {
				t.Error(err)
				return
			}
		}
		if err := post(unlimited, "/identity/login", wrongPassword, http.StatusTooManyRequests); err != nil {
			t.Error(err)
		}
	})
	defer logins.Wait()
	for range registrationAdmissionBudget + 1 {
		register(unlimited, http.StatusCreated)
	}
}

func TestRegistrationLimitSettingRefusesToStartOutsideABranch(t *testing.T) {
	t.Parallel()
	for name, extra := range map[string][]string{
		"production":              nil,
		"production branch":       {"API_BRANCH=tadoku/setting-0123abcd"},
		"shared development base": {"API_PRODUCTION=false"},
	} {
		ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
		output, err := apiCommand(ctx, t, append(extra, registrationLimitOff)...).CombinedOutput()
		cancel()
		if err == nil || !strings.Contains(string(output), "API_IDENTITY_REGISTRATION_LIMIT_DISABLED") {
			t.Errorf("%s: started or failed for another reason: %v: %s", name, err, output)
		}
	}
}
