package main

import (
	"context"
	"encoding/json"
	"math"
	"testing"
)

// Test safety: the failure modes are shared drift counted as noise so a real gain is rejected, a slow minority of
// in-run probes or candidate batches hidden by a median, a ceiling whose meaning shrinks with --batches, evidence
// without raw in-run probes or with a probe too short for a 95% interval being judged, an A/A margin below the 2%
// floor, automatic batch sizing under-sizing medium queries or jumping at 1 ms, a non-finite --batch-ms passing
// validation, and machineQuiet self-matching an ancestor shell or missing Linux Bazel and rules_go processes.

func TestJudgeCancelsSharedDriftAcrossPairsAndInRunProbes(t *testing.T) {
	t.Parallel()

	still, err := judge(quietSample(35, 0.90))
	if err != nil {
		t.Fatal(err)
	}
	sample := quietSample(35, 0.90)
	for i := range sample.Baseline {
		drift := 1 + 0.02*float64(i)
		sample.Baseline[i] *= drift
		sample.Candidate[i] *= drift
		sample.InRunProbe[i] *= drift
	}

	got, err := judge(sample)
	if err != nil {
		t.Fatalf("judge refused drifting but valid evidence: %v", err)
	}

	if err := got.unhealthy(); err != nil {
		t.Fatalf("2%% shared drift per batch was counted as noise: %v", err)
	}
	if math.Abs(got.Ratio-still.Ratio) > 1e-9 || math.Abs(got.High-still.High) > 1e-9 {
		t.Fatalf("drift moved the paired ratio to %.4f (CI high %.4f); without drift %.4f (%.4f)",
			got.Ratio,
			got.High,
			still.Ratio,
			still.High,
		)
	}
}

func TestJudgeFlagsASlowMinorityOfInRunProbes(t *testing.T) {
	t.Parallel()

	sample := quietSample(35, 0.90)
	for i := 0; i < 14; i++ {
		sample.InRunProbe[i*2] *= 3
	}

	got, err := judge(sample)
	if err != nil {
		t.Fatalf("judge refused valid evidence: %v", err)
	}

	err = got.unhealthy()
	refused(t, err, "host spread")
}

func TestJudgeReportsTheTotalTimeOfACandidateSlowInAMinorityOfBatches(t *testing.T) {
	t.Parallel()

	sample := quietSample(35, 0.90)
	for i := 0; i < 5; i++ {
		sample.Candidate[i*7] = sample.Baseline[i*7] * 3
	}

	got, err := judge(sample)
	if err != nil {
		t.Fatalf("judge refused valid evidence: %v", err)
	}

	if got.High >= 0.98 {
		t.Fatalf("median CI high %.4f; the slow minority should not move the median", got.High)
	}
	if got.Total <= 1 {
		t.Fatalf("total-time ratio %.4f hides 5 of 35 batches at 3x; want > 1", got.Total)
	}
}

func TestSpreadIsPerBatchSoTheCeilingMeansTheSameAtAnyBatchCount(t *testing.T) {
	t.Parallel()

	short, long := quietSample(16, 1), quietSample(64, 1)
	for _, sample := range []latency{short, long} {
		for i := range sample.Candidate {
			sample.Candidate[i] *= 1 + 0.02*(float64(i%8)-3.5)
		}
	}

	a, err := judge(short)
	if err != nil {
		t.Fatal(err)
	}
	b, err := judge(long)
	if err != nil {
		t.Fatal(err)
	}

	if math.Abs(a.PairSpread-b.PairSpread) > 1e-9 {
		t.Fatalf("pair spread %.6f at 16 batches but %.6f at 64; want equal", a.PairSpread, b.PairSpread)
	}
	if b.High-b.Low >= a.High-a.Low {
		t.Fatalf("CI width %.4f at 64 batches is not narrower than %.4f at 16", b.High-b.Low, a.High-a.Low)
	}
}

func TestJudgeRefusesEvidenceWithoutValidRawSamples(t *testing.T) {
	t.Parallel()

	var old latency
	err := json.Unmarshal([]byte(`{"baseline_ms":[100,100,100,100,100,100],"candidate_ms":[90,90,90,90,90,90],
		"probe_ms":[[100,100,100,100,100,100],[100,100,100,100,100,100]],"batch_noise":[0,0,0,0,0,0]}`), &old)
	if err != nil {
		t.Fatal(err)
	}
	_, err = judge(old)
	refused(t, err, "in_run_probe_ms")

	shortProbe := quietSample(15, 0.9)
	shortProbe.Probe = [2][]float64{shortProbe.Probe[0][:5], shortProbe.Probe[1][:5]}
	_, err = judge(shortProbe)
	refused(t, err, "probe needs at least 6 pairs")

	for _, corrupt := range []func(*latency){
		func(s *latency) { s.Candidate[3] = 0 },
		func(s *latency) { s.InRunProbe[3] = math.Inf(1) },
		func(s *latency) { s.Probe[1][2] = math.NaN() },
		func(s *latency) { s.Candidate = s.Candidate[1:] },
	} {
		sample := quietSample(15, 0.9)
		corrupt(&sample)
		if _, err := judge(sample); err == nil {
			t.Errorf("judge accepted corrupt evidence")
		}
	}
}

func TestAAMarginIsTheAABoundWithATwoPercentFloor(t *testing.T) {
	t.Parallel()

	identical, err := judge(quietSample(35, 1))
	if err != nil {
		t.Fatal(err)
	}
	biased, err := judge(quietSample(35, 1.06))
	if err != nil {
		t.Fatal(err)
	}

	if math.Abs(identical.margin()-noiseFloor) > 1e-9 {
		t.Fatalf("identical A/A margin %.4f; want the %.2f floor", identical.margin(), noiseFloor)
	}
	if want := 1.06*1.005*1.005 - 1; math.Abs(biased.margin()-want) > 1e-9 {
		t.Fatalf("6%% biased A/A with ±1%% pairs has margin %.6f; want its CI bound %.6f", biased.margin(), want)
	}
}

func TestMinimumPairsCoverTheMedianWithA95PercentInterval(t *testing.T) {
	t.Parallel()

	previous := 0
	for n := minNoisePairs; n <= 64; n++ {
		k := medianTailIndex(n)
		tail := 0.0
		for i := 0; i <= k; i++ {
			tail += math.Exp(logChoose(n, i) - float64(n)*math.Ln2)
		}

		if coverage := 1 - 2*tail; coverage < 0.95 {
			t.Errorf("n=%d: interval [d[%d], d[%d]] covers %.4f; want >= 0.95", n, k, n-1-k, coverage)
		}
		if k < previous {
			t.Errorf("n=%d trims %d per tail, fewer than n=%d trims (%d)", n, k, n-1, previous)
		}
		previous = k
	}
}

func TestChooseIterationsIsSmoothAndTargetsBatchDuration(t *testing.T) {
	t.Parallel()

	cases := []struct {
		name     string
		elapsed  float64
		batchMS  float64
		override int
		want     int
	}{
		{name: "explicit override", elapsed: 25, batchMS: 150, override: 8, want: 8},
		{name: "medium 25ms query", elapsed: 25, batchMS: 150, want: 6},
		{name: "10ms query", elapsed: 10, batchMS: 150, want: 15},
		{name: "just above 1ms", elapsed: 1.01, batchMS: 150, want: 149},
		{name: "just below 1ms", elapsed: 0.99, batchMS: 150, want: 152},
		{name: "fast 0.5ms query", elapsed: 0.5, batchMS: 150, want: 300},
		{name: "per-execution floor", elapsed: 0.01, batchMS: 50, want: 1667},
		{name: "missing plan time uses floor", elapsed: 0, batchMS: 50, want: 1667},
		{name: "iteration cap", elapsed: 0.1, batchMS: 1000, want: maxAutoIterations},
		{name: "huge finite batch-ms stays capped", elapsed: 0.5, batchMS: 1e300, want: maxAutoIterations},
		{name: "slow 10x query", elapsed: 250, batchMS: 150, want: 1},
	}

	for _, tc := range cases {
		got := chooseIterations(tc.elapsed, tc.batchMS, tc.override)
		if got != tc.want {
			t.Errorf("%s: chooseIterations(%.2f, %.1f, %d) = %d; want %d",
				tc.name, tc.elapsed, tc.batchMS, tc.override, got, tc.want)
		}
	}
}

func TestHeavyProcessMatcherIgnoresSelfAndCatchesLinuxBazel(t *testing.T) {
	t.Parallel()

	ancestors := map[int]bool{100: true, 200: true}
	if match := blockingProcess(100, []string{"/usr/bin/bazel", "build", "//..."}, ancestors); match != "" {
		t.Fatalf("ancestor process falsely blocked timing: %q", match)
	}

	for _, argv := range [][]string{
		{"/cache/xdg/bazelisk/bin/bazel", "build", "--config=agent", "//services/..."},
		{"/usr/bin/bazel", "--output_base=/tmp/x", "test", "//services/..."},
		{
			"bazel-out/k8-opt-exec/bin/external/rules_go++go_sdk+tadoku_go_sdk/builder_reset/builder",
			"compilepkg",
			"-sdk",
			"external/rules_go++go_sdk+tadoku_go_sdk",
			"-src",
			"tools/queryclimb/attempt.go",
		},
		{"/usr/bin/link", "-o", "out"},
		{"pnpm", "build"},
		{"sqlc", "generate"},
	} {
		if match := blockingProcess(999, argv, ancestors); match == "" {
			t.Errorf("expected heavy process %v to block timing", argv)
		}
	}

	for _, argv := range [][]string{
		{"postgres:", "tadoku", "qc_t1", "127.0.0.1", "idle"},
		{"bazel(homelab)", "-jar", "/cache/bazel/install/abc/A-server.jar", "--max_idle_secs=300"},
		{"/bin/bash", "-c", "pgrep -af BazelServer; bazel test //..."},
		{"flock", "/var/tmp/bazel-slots/1", "/usr/bin/bazel", "test", "//..."},
		{"/usr/local/bin/builder", "--help"},
	} {
		if match := blockingProcess(999, argv, ancestors); match != "" {
			t.Errorf("idle, shell or waiting process %v falsely matched %q", argv, match)
		}
	}
}

func TestTimingCommandsRefuseNonFiniteBatchDuration(t *testing.T) {
	t.Parallel()

	for _, value := range []string{"NaN", "Inf", "-Inf", "0"} {
		err := baseline(context.Background(), t.TempDir(), []string{"--batch-ms", value})
		refused(t, err, "batch-ms")

		err = attempt(context.Background(), t.TempDir(), []string{"--batch-ms", value})
		refused(t, err, "batch-ms")
	}
}

// quietSample returns collector-shaped evidence with ±0.5% alternating jitter on every series and the candidate at
// ratio times the baseline.
func quietSample(batches int, ratio float64) latency {
	wobble := func(i int, value float64) float64 {
		if i%2 == 0 {
			return value * 1.005
		}

		return value / 1.005
	}

	sample := latency{Probe: [2][]float64{make([]float64, 31), make([]float64, 31)}}
	for i := range 31 {
		sample.Probe[0][i] = wobble(i, 20)
		sample.Probe[1][i] = wobble(i+1, 20)
	}
	for i := range batches {
		sample.Baseline = append(sample.Baseline, wobble(i, 20))
		sample.Candidate = append(sample.Candidate, wobble(i+1, 20*ratio))
		sample.InRunProbe = append(sample.InRunProbe, wobble(i, 20))
	}

	return sample
}

func logChoose(n, k int) float64 {
	lgN, _ := math.Lgamma(float64(n + 1))
	lgK, _ := math.Lgamma(float64(k + 1))
	lgNK, _ := math.Lgamma(float64(n - k + 1))

	return lgN - lgK - lgNK
}
