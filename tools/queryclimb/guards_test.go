package main

import (
	"context"
	"encoding/json"
	"os"
	"path/filepath"
	"strings"
	"testing"
)

// Test safety: the failure modes are evidence written into a Git checkout, a binary built inside the measured
// checkout, a template built before origin/main gained a migration, rows kept in timed cases
// without page evidence, a raw A/A failure overwritten by a rerun, and a tail guard that rejects a candidate faster
// in every batch or accepts one whose slow minority costs more time than it saves.

func write(t *testing.T, path, body string) string {
	t.Helper()
	if err := os.MkdirAll(filepath.Dir(path), 0755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(body), 0644); err != nil {
		t.Fatal(err)
	}
	return path
}

func refused(t *testing.T, err error, want string) {
	t.Helper()
	if err == nil || !strings.Contains(err.Error(), want) {
		t.Fatalf("want refusal containing %q, got %v", want, err)
	}
}

func notRefused(t *testing.T, err error, refusal string) {
	t.Helper()
	if err != nil && strings.Contains(err.Error(), refusal) {
		t.Fatalf("unexpected refusal: %v", err)
	}
}

const metric = `[{"query":"q.Read","case":"c","fingerprint":"f"}]`

func TestGateRefusesFilesInsideGit(t *testing.T) {
	checkout := t.TempDir()
	if err := os.Mkdir(filepath.Join(checkout, ".git"), 0755); err != nil {
		t.Fatal(err)
	}
	inside := write(t, filepath.Join(checkout, "evidence", "metrics.json"), metric)
	refused(t, gate([]string{"--baseline", inside, "--candidate", inside,
		"--output", filepath.Join(checkout, "evidence", "gate.json")}), "inside the Git checkout")

	outside := write(t, filepath.Join(t.TempDir(), "metrics.json"), metric)
	if err := gate([]string{"--baseline", outside, "--candidate", outside,
		"--output", filepath.Join(t.TempDir(), "gate.json")}); err != nil {
		t.Fatal(err)
	}
}

func TestGateTailGuardJudgesTotalTimeAgainstTheBaseline(t *testing.T) {
	const tailFailure = "case total time exceeds its paired interval"

	for _, test := range []struct {
		name       string
		ratio      float64
		slowRatio  float64
		wantFailed bool
	}{
		{name: "faster in every batch but unevenly", ratio: 0.5, slowRatio: 0.7},
		{name: "slow minority outweighs the gain", ratio: 0.9, slowRatio: 3, wantFailed: true},
	} {
		t.Run(test.name, func(t *testing.T) {
			aa := quietSample(35, 1)
			aa.Query, aa.Case, aa.AA = "q.Read", "c", true
			candidate := quietSample(35, test.ratio)
			candidate.Query, candidate.Case = "q.Read", "c"
			for i := 0; i < 5; i++ {
				candidate.Candidate[i*7] = candidate.Baseline[i*7] * test.slowRatio
			}

			dir := t.TempDir()
			metrics := write(t, filepath.Join(dir, "metrics.json"), metric)
			evidence := func(name string, sample latency) string {
				body, err := json.Marshal([]latency{sample})
				if err != nil {
					t.Fatal(err)
				}
				return write(t, filepath.Join(dir, name), string(body))
			}
			result := filepath.Join(dir, "gate.json")
			err := gate([]string{
				"--mode", "candidate",
				"--target", "q.Read",
				"--baseline", metrics,
				"--candidate", metrics,
				"--aa-calibration", evidence("aa.json", aa),
				"--latency", evidence("latency.json", candidate),
				"--output", result,
			})

			var got struct {
				Failures []string `json:"failures"`
			}
			if readErr := readJSON(result, &got); readErr != nil {
				t.Fatalf("gate wrote no result: %v (gate: %v)", readErr, err)
			}
			if (err != nil) != test.wantFailed {
				t.Fatalf("gate error %v with failures %q; want failed %t", err, got.Failures, test.wantFailed)
			}
			if strings.Contains(strings.Join(got.Failures, "\n"), tailFailure) != test.wantFailed {
				t.Fatalf("failures %q; want tail failure %t", got.Failures, test.wantFailed)
			}
		})
	}
}

func TestBinaryMustBeOutsideMeasuredCheckout(t *testing.T) {
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	refused(t, frozenBinary(filepath.Dir(executable)), "outside the measured checkout")

	bazelBuilt := t.TempDir()
	if err := os.Symlink(filepath.Dir(executable), filepath.Join(bazelBuilt, "bazel-out")); err != nil {
		t.Fatal(err)
	}
	refused(t, frozenBinary(bazelBuilt), "outside the measured checkout")

	if err := frozenBinary(t.TempDir()); err != nil {
		t.Fatal(err)
	}
}

// run.sh execs the binary Bazel built in the checkout; its lock wrapper and the other commands that measure nothing
// must still run, while measuring commands refuse it.
func TestOnlyMeasuringCommandsNeedAFrozenBinary(t *testing.T) {
	executable, err := os.Executable()
	if err != nil {
		t.Fatal(err)
	}
	checkout := filepath.Dir(executable)
	if err := run(t.Context(), []string{"--root", checkout, "exec", "true"}); err != nil {
		t.Fatalf("exec from the checkout's own binary: %v", err)
	}
	refused(t, run(t.Context(), []string{"--root", checkout, "baseline"}), "outside the measured checkout")
}

func TestTemplateMustMatchOriginMainMigrations(t *testing.T) {
	main := map[string]string{"0001_a.up.sql": "1", "0002_b.up.sql": "2"}
	stale := map[string]string{"0001_a.up.sql": "1"}
	refused(t, compareTemplateManifest("qc_template", main, stale), "rebuild it with init")
	if err := compareTemplateManifest("qc_template", main, main); err != nil {
		t.Fatal(err)
	}
}

func TestTimedCasesKeepRowsOnlyForPageEvidence(t *testing.T) {
	ctx := context.Background()
	rows := write(t, filepath.Join(t.TempDir(), "cases.json"),
		`[{"name":"c","query":"q.Read","tenant":"t","args":[],"include_rows":true}]`)
	var clones measurementClones
	defer clones.close(ctx)
	_, err := clones.collectBaseline(ctx, t.TempDir(), t.TempDir(), "qc_a", "qc_a", rows, 0, defaultBatchMS, 15, "", "")
	refused(t, err, "include_rows")

	oracle := write(t, filepath.Join(t.TempDir(), "oracle.json"),
		`[{"query":"q.Read","case":"c","tenant":"t","args":[],"tie_columns":[0],"offset_arg":0,"limit_arg":1,`+
			`"sql_hash":"`+strings.Repeat("0", 64)+`","database":"qc_a","rows":[]}]`)
	_, err = clones.collectBaseline(
		ctx, t.TempDir(), t.TempDir(), "qc_a", "qc_a", rows, 0, defaultBatchMS, 15, "", oracle,
	)
	notRefused(t, err, "include_rows")
}

func TestBaselineKeepsEarlierRawResults(t *testing.T) {
	ctx := context.Background()
	kept := write(t, filepath.Join(t.TempDir(), "aa.json"), "[]")
	refused(t, baseline(ctx, t.TempDir(), []string{"--output", kept}), "already exists")

	fresh := filepath.Join(t.TempDir(), "aa.json")
	notRefused(t, baseline(ctx, t.TempDir(), []string{"--output", fresh}), "already exists")
}
