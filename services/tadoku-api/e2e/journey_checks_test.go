package e2e_test

import (
	"context"
	"net/http"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

const journeyProbeEnv = "TADOKU_E2E_JOURNEY_PROBE"

// TestJourneyRunnerGuards runs each probe in a child test process, because the probe must fail its own process, not
// this test. The child gets no Bazel shard or XML report variables, so it runs the probe and leaves this test's
// report alone.
func TestJourneyRunnerGuards(t *testing.T) {
	t.Parallel()
	for _, probe := range []struct {
		name string
		want []string
	}{
		{
			name: "TestProbeLeakedConnection",
			want: []string{"probe leaked a connection", "timed out closing test database pools"},
		},
		{name: "TestProbeJourneyResetTwice", want: []string{"a serial journey is reset once"}},
		{name: "TestProbeJourneyLeavesFault", want: []string{"remove a fault afterReset installs in its cleanup"}},
		{
			name: "TestProbeFailureLeavesSharedState",
			want: []string{"probe failure", "production baseline subjects hold []", "the Flipt fixture is unavailable"},
		},
	} {
		t.Run(probe.name, func(t *testing.T) {
			ctx, cancel := context.WithTimeout(t.Context(), time.Minute)
			defer cancel()
			command := exec.CommandContext(ctx, os.Args[0], "-test.run=^"+probe.name+"$", "-test.v")
			command.Env = []string{journeyProbeEnv + "=1"}
			for _, variable := range os.Environ() {
				if !strings.HasPrefix(variable, "XML_OUTPUT_FILE=") && !strings.HasPrefix(variable, "TEST_SHARD_") &&
					!strings.HasPrefix(variable, "TEST_TOTAL_SHARDS=") {
					command.Env = append(command.Env, variable)
				}
			}
			output, err := command.CombinedOutput()
			missing := func(want string) bool { return !strings.Contains(string(output), want) }
			if ctx.Err() != nil || err == nil || slices.ContainsFunc(probe.want, missing) {
				t.Fatalf("probe error = %v, want a failure containing %q\n%s", err, probe.want, output)
			}
		})
	}
}

func TestProbeLeakedConnection(t *testing.T) {
	if os.Getenv(journeyProbeEnv) == "" {
		return
	}
	serialtest.Require(t, "a connection held through teardown")
	if _, err := api.db.AppPool.Acquire(t.Context()); err != nil {
		t.Fatal(err)
	}
	t.Fatal("probe leaked a connection")
}

func TestProbeJourneyResetTwice(t *testing.T) {
	if os.Getenv(journeyProbeEnv) == "" {
		return
	}
	runJourneyWithSetup(t, api, api.handler, "ModerationAuditFailure", func(t *testing.T) {
		api.resetDatabase(t, t.Context(), nil)
	}, nil, moderationAuditFailureSteps)
}

func TestProbeJourneyLeavesFault(t *testing.T) {
	if os.Getenv(journeyProbeEnv) == "" {
		return
	}
	runJourneyWithSetup(t, api, api.handler, "ModerationAuditFailure", func(t *testing.T) {
		serialtest.Require(t, "a schema fault")
		_, err := api.db.Pool.Exec(t.Context(), `create function probe_fault() returns trigger language plpgsql as $$
			begin
				raise exception 'probe fault' using errcode = 'disk_full';
			end
			$$;
			create trigger probe_fault before insert on moderation_audit_log
				for each row execute function probe_fault()`)
		if err != nil {
			t.Fatal(err)
		}
	}, nil, moderationAuditFailureSteps)
}

// TestProbeFailureLeavesSharedState fails after changing what each of the suite's final checks reads, so its process
// must report both on top of the failure.
func TestProbeFailureLeavesSharedState(t *testing.T) {
	if os.Getenv(journeyProbeEnv) == "" {
		return
	}
	serialtest.Require(t, "the production relationship baseline and a Flipt fault")
	if _, err := api.db.Pool.Exec(t.Context(), "delete from permission_relationships"); err != nil {
		t.Fatal(err)
	}
	flipt.SetUnavailable(true)
	t.Fatal("probe failure")
}

func TestStepDirNames(t *testing.T) {
	tests := []struct {
		name  string
		steps []step
		want  []string
	}{
		{
			name: "request then verify",
			steps: []step{
				{request: "create", as: admin, want: http.StatusCreated},
				{verify: "stored"},
			},
			want: []string{"01_create", "02_stored"},
		},
		{name: "no steps"},
		{name: "both kinds", steps: []step{{request: "a", verify: "b", as: admin, want: http.StatusOK}}},
		{name: "neither kind", steps: []step{{as: admin, want: http.StatusOK}}},
		{name: "request without cast member", steps: []step{{request: "a", want: http.StatusOK}}},
		{name: "request without status", steps: []step{{request: "a", as: guest}}},
		{name: "verify with others", steps: []step{{verify: "a", others: cast{guest: http.StatusOK}}}},
		{name: "uppercase name", steps: []step{{request: "Create", as: admin, want: http.StatusCreated}}},
		{
			name:  "cache snapshot",
			steps: []step{{valkey: "separate_keys"}},
			want:  []string{"01_separate_keys"},
		},
		{
			name:  "scoped worker",
			steps: []step{{job: "run_branch_worker", forTenant: "e2e/alpha-0000000a"}},
			want:  []string{"01_run_branch_worker"},
		},
		{name: "branch worker missing tenant", steps: []step{{job: "run_branch_worker"}}},
		{
			name:  "branch worker invalid tenant",
			steps: []step{{job: "run_branch_worker", forTenant: "invalid"}},
		},
		{
			name:  "branch worker canonical tenant",
			steps: []step{{job: "run_branch_worker", forTenant: "tadoku/prod"}},
		},
		{
			name:  "base worker tenant",
			steps: []step{{job: "run_worker", forTenant: "e2e/alpha-0000000a"}},
		},
		{
			name:  "request with worker tenant",
			steps: []step{{request: "read", as: admin, want: http.StatusOK, forTenant: "e2e/alpha-0000000a"}},
		},
		{name: "cache snapshot with request", steps: []step{{valkey: "keys", request: "read"}}},
		{name: "cache snapshot with actor", steps: []step{{valkey: "keys", as: admin}}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			got, err := stepDirNames(test.steps)
			if test.want == nil {
				if err == nil {
					t.Fatalf("names=%v, want error", got)
				}
				return
			}
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(got, test.want) {
				t.Errorf("names=%v, want %v", got, test.want)
			}
		})
	}
}

func TestCheckJourneyFiles(t *testing.T) {
	steps := []step{
		{request: "create", as: admin, want: http.StatusCreated},
		{verify: "stored"},
	}
	names := []string{"01_create", "02_stored"}
	write := func(t *testing.T, path string) {
		t.Helper()
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, nil, 0o644); err != nil {
			t.Fatal(err)
		}
	}
	remove := func(t *testing.T, path string) {
		t.Helper()
		if err := os.RemoveAll(path); err != nil {
			t.Fatal(err)
		}
	}
	journey := func(t *testing.T) string {
		directory := t.TempDir()
		write(t, filepath.Join(directory, "setup.sql"))
		write(t, filepath.Join(directory, "01_create", "request.http"))
		write(t, filepath.Join(directory, "01_create", "golden.http"))
		write(t, filepath.Join(directory, "02_stored", "verify.sql"))
		write(t, filepath.Join(directory, "02_stored", "verify.json"))
		return directory
	}

	t.Run("complete journey", func(t *testing.T) {
		if err := checkJourneyFiles(journey(t), steps, names, false); err != nil {
			t.Fatal(err)
		}
	})

	corruptions := []struct {
		name    string
		corrupt func(t *testing.T, directory string)
	}{
		{name: "unknown file", corrupt: func(t *testing.T, directory string) {
			write(t, filepath.Join(directory, "notes.md"))
		}},
		{name: "unknown directory", corrupt: func(t *testing.T, directory string) {
			write(t, filepath.Join(directory, "03_extra", "request.http"))
		}},
		{name: "extra step file", corrupt: func(t *testing.T, directory string) {
			write(t, filepath.Join(directory, "01_create", "setup.sql"))
		}},
		{name: "missing step file", corrupt: func(t *testing.T, directory string) {
			remove(t, filepath.Join(directory, "02_stored", "verify.json"))
		}},
		{name: "missing step", corrupt: func(t *testing.T, directory string) {
			remove(t, filepath.Join(directory, "01_create"))
		}},
	}
	for _, test := range corruptions {
		t.Run(test.name, func(t *testing.T) {
			directory := journey(t)
			test.corrupt(t, directory)
			if err := checkJourneyFiles(directory, steps, names, false); err == nil {
				t.Fatal("corrupt journey directory accepted")
			}
		})
	}

	t.Run("new steps without goldens", func(t *testing.T) {
		directory := journey(t)
		remove(t, filepath.Join(directory, "01_create", "golden.http"))
		remove(t, filepath.Join(directory, "02_stored", "verify.json"))
		if err := checkJourneyFiles(directory, steps, names, false); err == nil {
			t.Error("missing goldens accepted outside -update-goldens")
		}
		if err := checkJourneyFiles(directory, steps, names, true); err != nil {
			t.Errorf("-update-goldens refused steps it records: %v", err)
		}
		remove(t, filepath.Join(directory, "01_create", "request.http"))
		if err := checkJourneyFiles(directory, steps, names, true); err == nil {
			t.Error("-update-goldens accepted a step without its request")
		}
	})

	t.Run("new output-only step without its directory", func(t *testing.T) {
		directory := journey(t)
		steps := append(slices.Clone(steps), step{valkey: "cache_keys"})
		names := append(slices.Clone(names), "03_cache_keys")
		if err := checkJourneyFiles(directory, steps, names, false); err == nil {
			t.Error("a missing step directory accepted outside -update-goldens")
		}
		if err := checkJourneyFiles(directory, steps, names, true); err != nil {
			t.Errorf("-update-goldens refused an output-only step it records: %v", err)
		}
	})
}

func TestWrapVerifyQuery(t *testing.T) {
	got := wrapVerifyQuery("select 1 as one;\n")
	want := "select coalesce(json_agg(q), '[]'::json)::text from (select 1 as one) as q"
	if got != want {
		t.Errorf("query=%q, want %q", got, want)
	}
}
