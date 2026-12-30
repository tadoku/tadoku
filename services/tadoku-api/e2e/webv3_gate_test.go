package e2e_test

import (
	"context"
	"fmt"
	"net/http"
	"os/exec"
	"strings"
	"testing"
	"time"

	"github.com/bazelbuild/rules_go/go/runfiles"
	"github.com/golang-jwt/jwt/v4"
)

func TestWebv3GateScope(t *testing.T) {
	api.resetDatabase(t, t.Context(), []string{"testdata/Webv3Gate/setup.sql"},
		"testdata/AuthzProxyProxyAdminCheck/200_admin/relationships.json")
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		api.resetDatabase(t, ctx, nil)
	})

	t.Run("API", func(t *testing.T) {
		base := startAPI(t, "API_PRODUCTION=false", "API_BRANCH=webv3-gate", registrationLimitOff)
		checkProxyAdmin(t, base, http.StatusForbidden)
		check := func(claim string, want int, branches ...string) {
			t.Helper()
			claims, err := castClaimsFor(claim, guest)
			if err != nil {
				t.Fatal(err)
			}
			now := time.Now()
			claims.IssuedAt, claims.NotBefore = jwt.NewNumericDate(now), jwt.NewNumericDate(now.Add(-time.Minute))
			claims.ExpiresAt = jwt.NewNumericDate(now.Add(time.Minute))
			token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
			token.Header["kid"] = scenarioSigner.kid
			signed, err := token.SignedString(scenarioSigner.key)
			if err != nil {
				t.Fatal(err)
			}

			req, err := http.NewRequestWithContext(t.Context(), http.MethodGet, base+"/identity/session", nil)
			if err != nil {
				t.Fatal(err)
			}
			req.Header.Set("Authorization", "Bearer "+signed)
			for _, b := range branches {
				req.Header.Add("X-Dev-Branch", b)
			}
			res, err := http.DefaultClient.Do(req)
			if err != nil {
				t.Fatal(err)
			}
			res.Body.Close()
			if res.StatusCode != want {
				t.Errorf("claim %q, branches %v got %d, want %d", claim, branches, res.StatusCode, want)
			}
		}

		for i := 1; i <= 6; i++ {
			b := fmt.Sprintf("webv3-gate-%08d", i)
			check("tadoku/"+b, http.StatusOK, b)
		}

		const first = "webv3-gate-00000001"
		const second = "webv3-gate-00000002"
		check("tadoku/"+first, http.StatusMisdirectedRequest)
		check("tadoku/"+first, http.StatusMisdirectedRequest, second)
		check("tadoku/"+first, http.StatusMisdirectedRequest, first, second)
		check("tadoku/prod", http.StatusMisdirectedRequest, "prod")
		check("tadoku/webv3-gate-00000007", http.StatusMisdirectedRequest, "webv3-gate-00000007")
	})

	t.Run("base", func(t *testing.T) {
		checkProxyAdmin(t, startAPI(t, "API_PRODUCTION=false"), http.StatusOK)
	})

	t.Run("production", func(t *testing.T) {
		ctx, cancel := context.WithTimeout(t.Context(), 10*time.Second)
		defer cancel()
		output, err := apiCommand(ctx, t, "API_PRODUCTION=true", "API_BRANCH=webv3-gate").CombinedOutput()
		if err == nil || !strings.Contains(string(output), "API_PRODUCTION=false") {
			t.Fatalf("gate production guard: %v %s", err, output)
		}
	})

	t.Run("worker", func(t *testing.T) {
		startWorkerBinary(t, "http://127.0.0.1:8080", "WORKER_BRANCH=webv3-gate")

		for i := 1; i <= 6; i++ {
			key := fmt.Sprintf("tadoku/webv3-gate-%08d", i)
			if failed := waitForWorker(t, api, key); failed != 0 {
				t.Fatalf("%s failed %d jobs", key, failed)
			}
		}

		var completed, untouched int
		err := api.db.Pool.QueryRow(t.Context(), `select
			count(*) filter (where state = 'completed'),
			count(*) filter (where state = 'pending' and tenant in ('tadoku/prod', 'tadoku/webv3-gate-00000007'))
			from jobs
			where task_type = 'leaderboard.invalidate_official.v1'`).Scan(&completed, &untouched)
		if err != nil || completed != 6 || untouched != 2 {
			t.Fatalf("completed=%d untouched=%d error=%v", completed, untouched, err)
		}
	})
}

func workerCommand(t *testing.T, args ...string) *exec.Cmd {
	t.Helper()
	bin, err := runfiles.Rlocation("tadoku/services/tadoku-api/cmd/tadoku-worker/tadoku-worker_/tadoku-worker")
	if err != nil {
		t.Fatal(err)
	}
	db := api.db.AppPool.Config().ConnConfig
	cmd := exec.CommandContext(t.Context(), bin, args...)
	cmd.Env = []string{
		"WORKER_POSTGRES_HOST=" + db.Host,
		fmt.Sprintf("WORKER_POSTGRES_PORT=%d", db.Port),
		"WORKER_POSTGRES_DATABASE=" + db.Database,
		"WORKER_POSTGRES_USER=" + db.User,
		"WORKER_POSTGRES_PASSWORD=" + db.Password,
		"WORKER_POSTGRES_SSLMODE=disable",
	}
	return cmd
}

func startWorkerBinary(t *testing.T, rendererURL string, extra ...string) {
	t.Helper()
	cmd := workerCommand(t)
	cmd.Env = append(cmd.Env, "WORKER_EMAIL_RENDERER_URL="+rendererURL)
	cmd.Env = append(cmd.Env, extra...)
	startServiceBinary(t, cmd, "WORKER")
}

func checkProxyAdmin(t *testing.T, base string, want int) {
	t.Helper()
	body := strings.NewReader(`{"subject":"22222222-2222-4222-8222-222222222222"}`)
	url := base + "/authz/internal/v1/proxy/admin-check"
	req, err := http.NewRequestWithContext(t.Context(), http.MethodPost, url, body)
	if err != nil {
		t.Fatal(err)
	}
	req.Header.Set("X-Dev-Branch", "webv3-gate-00000001")
	req.Header.Set("Authorization", "Bearer "+callbackToken)
	req.Header.Set("Content-Type", "application/json")

	resp, err := http.DefaultClient.Do(req)
	if err != nil {
		t.Fatal(err)
	}
	resp.Body.Close()
	if resp.StatusCode != want {
		t.Errorf("production administrator callback: got %d, want %d", resp.StatusCode, want)
	}
}
