package main

import (
	"fmt"
	"math"
	"os"
	"path/filepath"
	"slices"
	"strconv"
	"strings"
)

const (
	defaultBatchMS    = 50.0
	defaultBatches    = 35
	maxAutoIterations = 5000
	probePairs        = 31
	noiseCeiling      = 0.10
	minBatches        = 15
	minNoisePairs     = 6
)

func validateTiming(batches, iterations int, batchMS float64) error {
	if batches < minBatches || iterations < 0 || !(batchMS > 0) || math.IsInf(batchMS, 1) {
		return fmt.Errorf(
			"need at least %d batches; iterations must be nonnegative and batch-ms positive and finite",
			minBatches,
		)
	}

	return nil
}

func chooseIterations(elapsedMS, targetBatchMS float64, override int) int {
	if override > 0 {
		return override
	}
	perExec := math.Max(0.03, elapsedMS)
	return max(1, int(math.Min(maxAutoIterations, math.Ceil(targetBatchMS/perExec))))
}

func pairedLogRatios(a, b []float64) []float64 {
	ratios := make([]float64, len(a))
	for i := range a {
		ratios[i] = math.Log(b[i] / a[i])
	}
	slices.Sort(ratios)
	return ratios
}

// medianTailIndex returns k such that [sorted[k], sorted[n-1-k]] is the narrowest exact >=95%
// two-sided sign-test confidence interval for the median. n must be at least minNoisePairs, the
// shortest series whose widest interval reaches 95% coverage.
func medianTailIndex(n int) int {
	logDenom := float64(n) * math.Ln2
	lgN, _ := math.Lgamma(float64(n + 1))
	best := 0
	cum := 0.0
	for k := 0; k < n/2; k++ {
		lgK, _ := math.Lgamma(float64(k + 1))
		lgNK, _ := math.Lgamma(float64(n - k + 1))
		cum += math.Exp(lgN - lgK - lgNK - logDenom)
		if 2*cum > 0.05 {
			break
		}
		best = k
	}

	return best
}

func pairedAANoise(a, b []float64) float64 {
	d := pairedLogRatios(a, b)
	k := medianTailIndex(len(d))
	bound := math.Max(math.Abs(d[k]), math.Abs(d[len(d)-1-k]))
	unpaired := math.Abs(math.Log(median(b) / median(a)))
	return math.Expm1(math.Max(bound, unpaired))
}

func pairedABNoise(a, b []float64) float64 {
	d := pairedLogRatios(a, b)
	k := medianTailIndex(len(d))
	return math.Expm1((d[len(d)-1-k] - d[k]) / 2)
}

func pairedRatio(a, b []float64) float64 {
	return math.Exp(median(pairedLogRatios(a, b)))
}

func relativeDrift(a, b float64) float64 {
	return math.Expm1(math.Abs(math.Log(b / a)))
}

func ancestorPIDs() map[int]bool {
	ancestors := map[int]bool{}
	pid := os.Getpid()
	for pid > 1 && !ancestors[pid] {
		ancestors[pid] = true
		data, err := os.ReadFile("/proc/" + strconv.Itoa(pid) + "/status")
		if err != nil {
			break
		}
		next := 0
		for _, line := range strings.Split(string(data), "\n") {
			if rest, ok := strings.CutPrefix(line, "PPid:"); ok {
				next, _ = strconv.Atoi(strings.TrimSpace(rest))
				break
			}
		}
		pid = next
	}
	return ancestors
}

func blockingProcess(pid int, argv []string, ancestors map[int]bool) string {
	if ancestors[pid] || len(argv) == 0 {
		return ""
	}
	base := filepath.Base(argv[0])
	switch base {
	case "builder":
		if len(argv) > 1 && argv[1] == "compilepkg" {
			return "builder compilepkg"
		}
	case "link":
		if slices.Contains(argv[1:], "-o") {
			return "link -o"
		}
	case "sqlc":
		if slices.Contains(argv[1:], "generate") {
			return "sqlc generate"
		}
	case "pnpm":
		if slices.Contains(argv[1:], "build") {
			return "pnpm build"
		}
	case "bazel":
		for _, arg := range argv[1:] {
			if strings.HasPrefix(arg, "-") {
				continue
			}
			if arg == "build" || arg == "test" || arg == "run" {
				return "bazel " + arg
			}
			break
		}
	}
	return ""
}
