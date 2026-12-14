package main

import (
	"context"
	"math"
	"testing"
)

// Test safety: the failure modes are a single transient spike aborting an otherwise quiet probe or A/A run,
// sustained jitter, bias or mid-run A/B corruption slipping past the 10% noise gate, slow shared drift
// skewing the paired ratio, a probe too short for a 95% interval passing with lower coverage, automatic batch
// sizing under-sizing medium queries or jumping at 1 ms, a non-finite --batch-ms passing validation, and
// machineQuiet self-matching an ancestor shell or missing Linux Bazel and rules_go processes.

func TestPairedAANoiseToleratesIsolatedSpikeAndRejectsSustainedNoise(t *testing.T) {
	t.Parallel()

	quietProbeA := []float64{20.0, 20.1, 19.9, 20.0, 20.2, 19.8, 20.1, 20.0, 19.9}
	quietProbeB := []float64{20.1, 23.8, 20.0, 19.9, 20.1, 20.0, 19.9, 20.1, 20.0}

	noise := pairedAANoise(quietProbeA, quietProbeB)

	if noise > 0.03 {
		t.Fatalf("single spike in 9-pair probe inflated noise to %.4f; want <= 0.03", noise)
	}

	sustainedA := make([]float64, 15)
	sustainedB := make([]float64, 15)
	for i := range sustainedA {
		sustainedA[i] = 20.0
		if i%2 == 0 {
			sustainedB[i] = 22.8
		} else {
			sustainedB[i] = 17.5
		}
	}

	sustainedNoise := pairedAANoise(sustainedA, sustainedB)

	if sustainedNoise <= 0.10 {
		t.Fatalf("sustained +-14%% jitter gave noise %.4f; want > 0.10", sustainedNoise)
	}

	biasedA := make([]float64, 15)
	biasedB := make([]float64, 15)
	for i := range biasedA {
		biasedA[i] = 100.0
		biasedB[i] = 106.0
	}

	biasedNoise := pairedAANoise(biasedA, biasedB)

	if math.Abs(biasedNoise-0.06) > 1e-9 {
		t.Fatalf("constant 6%% A/A shift gave %.6f; want 0.06", biasedNoise)
	}
}

func TestMeasuredNoiseCatchesMidRunABCorruptionAndIgnoresStoredClaims(t *testing.T) {
	t.Parallel()

	cleanProbe := [2][]float64{{100, 100, 100, 100, 100, 100}, {100, 100, 100, 100, 100, 100}}
	corrupted := latency{
		Query:      "logs.ListLogsForContest",
		Case:       "midrun",
		Baseline:   make([]float64, 15),
		Candidate:  make([]float64, 15),
		Probe:      cleanProbe,
		BatchNoise: make([]float64, 15),
		Noise:      0,
		Threshold:  0.02,
		AA:         false,
	}
	for i := range corrupted.Baseline {
		corrupted.Baseline[i] = 100
		if i < 7 {
			corrupted.Candidate[i] = 75
		} else {
			corrupted.Candidate[i] = 105
		}
	}

	noise, err := measuredNoise(corrupted)
	if err != nil {
		t.Fatalf("measuredNoise returned unexpected error: %v", err)
	}

	if noise <= 0.10 {
		t.Fatalf("mid-run A/B corruption gave noise %.4f; want > 0.10", noise)
	}

	oneSpike := latency{
		Query:      "logs.ListLogsForContest",
		Case:       "one-spike",
		Baseline:   make([]float64, 15),
		Candidate:  make([]float64, 15),
		Probe:      cleanProbe,
		BatchNoise: make([]float64, 15),
		AA:         false,
	}
	for i := range oneSpike.Baseline {
		oneSpike.Baseline[i] = 100
		oneSpike.Candidate[i] = 85
		oneSpike.BatchNoise[i] = 0.015
	}
	oneSpike.BatchNoise[7] = 0.16

	spikeNoise, err := measuredNoise(oneSpike)
	if err != nil {
		t.Fatalf("measuredNoise failed on single batch_noise spike: %v", err)
	}

	if spikeNoise > 0.02 {
		t.Fatalf("single batch_noise spike inflated noise to %.4f; want <= 0.02", spikeNoise)
	}
}

func TestPairedRatioCancelsSharedDrift(t *testing.T) {
	t.Parallel()

	baseline := make([]float64, 15)
	candidate := make([]float64, 15)
	for i := range baseline {
		drift := 1.0 + 0.02*float64(i)
		baseline[i] = 20.0 * drift
		candidate[i] = 18.0 * drift
	}

	ratio := pairedRatio(baseline, candidate)
	noise := pairedABNoise(baseline, candidate)

	if math.Abs(ratio-0.90) > 1e-9 {
		t.Fatalf("pairedRatio under shared drift = %.6f; want 0.90", ratio)
	}
	if noise > 1e-9 {
		t.Fatalf("pairedABNoise under shared drift = %.6f; want 0", noise)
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

func TestMeasuredNoiseRefusesProbesTooShortForA95PercentInterval(t *testing.T) {
	t.Parallel()

	sample := func(pairs int) latency {
		probe := make([]float64, pairs)
		for i := range probe {
			probe[i] = 100
		}

		return latency{
			Baseline:   make15(100),
			Candidate:  make15(90),
			Probe:      [2][]float64{probe, probe},
			BatchNoise: make([]float64, 15),
		}
	}

	_, err := measuredNoise(sample(5))
	refused(t, err, "probe needs at least 6 pairs")
	if _, err := measuredNoise(sample(6)); err != nil {
		t.Fatalf("6-pair probe refused: %v", err)
	}

	previous := 0
	for n := 6; n <= 64; n++ {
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

func TestTimingCommandsRefuseNonFiniteBatchDuration(t *testing.T) {
	t.Parallel()

	for _, value := range []string{"NaN", "Inf", "-Inf", "0"} {
		err := baseline(context.Background(), t.TempDir(), []string{"--batch-ms", value})
		refused(t, err, "batch-ms")

		err = attempt(context.Background(), t.TempDir(), []string{"--batch-ms", value})
		refused(t, err, "batch-ms")
	}
}

func make15(value float64) []float64 {
	series := make([]float64, 15)
	for i := range series {
		series[i] = value
	}

	return series
}

func logChoose(n, k int) float64 {
	lgN, _ := math.Lgamma(float64(n + 1))
	lgK, _ := math.Lgamma(float64(k + 1))
	lgNK, _ := math.Lgamma(float64(n - k + 1))

	return lgN - lgK - lgNK
}
