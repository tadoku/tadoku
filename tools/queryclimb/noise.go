package main

import (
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
)

func chooseIterations(elapsedMS, targetBatchMS float64, override int) int {
	if override > 0 {
		return override
	}
	if targetBatchMS <= 0 {
		targetBatchMS = defaultBatchMS
	}
	perExec := math.Max(0.03, elapsedMS)
	return max(1, min(maxAutoIterations, int(math.Ceil(targetBatchMS/perExec))))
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
// two-sided sign-test confidence interval for the median. Small probes (n < 7) trim one outlier
// per tail so a single transient spike does not dominate while >=2 spikes still fail.
func medianTailIndex(n int) int {
	logDenom := float64(n) * math.Ln2
	lgN, _ := math.Lgamma(float64(n + 1))
	best := -1
	cum := 0.0
	for k := 0; k < n/2; k++ {
		lgK, _ := math.Lgamma(float64(k + 1))
		lgNK, _ := math.Lgamma(float64(n - k + 1))
		cum += math.Exp(lgN - lgK - lgNK - logDenom)
		if 2*cum <= 0.05 {
			best = k
		} else {
			break
		}
	}
	if best < 0 {
		return min(1, n/2)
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
	if len(a) == len(b) && len(a) > 0 {
		return math.Exp(median(pairedLogRatios(a, b)))
	}
	return median(b) / median(a)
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
	case "compilepkg":
		return "compilepkg"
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
	case "java":
		for _, arg := range argv[1:] {
			if strings.Contains(arg, "BazelServer") {
				return "BazelServer"
			}
		}
	}
	return ""
}
