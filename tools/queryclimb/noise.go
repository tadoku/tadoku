package main

import (
	"errors"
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
	noiseCeiling      = 0.15
	noiseFloor        = 0.02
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

// timing is one case's paired evidence reduced to the numbers the E2 gate judges. Spreads are per-batch robust
// standard deviations of log ratios, so they do not shrink with --batches; Low and High bound the paired median
// ratio with an exact 95% sign-test interval; Total is the candidate's total time over the baseline's without the
// single pair that most favors each side, so one transient spike cannot decide it.
type timing struct {
	ProbeSpread, PairSpread, HostSpread float64
	Low, High, Ratio, Total             float64
}

// judge validates raw latency evidence and reduces it to a timing. The in-run probe is compared with the geometric
// mean of its own batch's pair, so drift shared by all three clones cancels.
func judge(s latency) (timing, error) {
	n := len(s.Baseline)
	if len(s.Probe[0]) < minNoisePairs {
		return timing{}, fmt.Errorf("probe needs at least %d pairs for a 95%% interval; recollect it", minNoisePairs)
	}
	if len(s.Probe[0]) != len(s.Probe[1]) || n < minNoisePairs || n != len(s.Candidate) {
		return timing{}, errors.New("missing raw noise samples")
	}
	if len(s.InRunProbe) != n {
		return timing{}, errors.New("in_run_probe_ms needs one raw probe per batch; recollect older evidence")
	}
	for _, series := range [][]float64{s.Probe[0], s.Probe[1], s.Baseline, s.Candidate, s.InRunProbe} {
		for _, value := range series {
			if !(value > 0) || math.IsInf(value, 0) {
				return timing{}, errors.New("invalid latency sample")
			}
		}
	}

	pairs := pairedLogRatios(s.Baseline, s.Candidate)
	host := make([]float64, n)
	baselineTotal, candidateTotal := 0.0, 0.0
	slowest, fastest := 0, 0
	for i := range n {
		host[i] = math.Log(s.InRunProbe[i]) - (math.Log(s.Baseline[i])+math.Log(s.Candidate[i]))/2
		baselineTotal += s.Baseline[i]
		candidateTotal += s.Candidate[i]
		if s.Candidate[i]-s.Baseline[i] > s.Candidate[slowest]-s.Baseline[slowest] {
			slowest = i
		}
		if s.Candidate[i]-s.Baseline[i] < s.Candidate[fastest]-s.Baseline[fastest] {
			fastest = i
		}
	}
	if fastest == slowest {
		fastest = (slowest + 1) % n
	}
	for _, i := range []int{slowest, fastest} {
		baselineTotal -= s.Baseline[i]
		candidateTotal -= s.Candidate[i]
	}
	k := medianTailIndex(n)

	return timing{
		ProbeSpread: spread(pairedLogRatios(s.Probe[0], s.Probe[1])),
		PairSpread:  spread(pairs),
		HostSpread:  spread(host),
		Low:         math.Exp(pairs[k]),
		High:        math.Exp(pairs[n-1-k]),
		Ratio:       math.Exp(median(pairs)),
		Total:       candidateTotal / baselineTotal,
	}, nil
}

func (t timing) unhealthy() error {
	for _, check := range []struct {
		name  string
		value float64
	}{
		{"probe spread", t.ProbeSpread},
		{"pair spread", t.PairSpread},
		{"host spread", t.HostSpread},
	} {
		if check.value > noiseCeiling {
			return fmt.Errorf("%s %.2f%% exceeds %.0f%%", check.name, check.value*100, noiseCeiling*100)
		}
	}

	return nil
}

// margin is an A/A timing's bias bound: the larger end of its 95% interval, never below noiseFloor.
func (t timing) margin() float64 {
	bound := math.Max(math.Abs(math.Log(t.Low)), math.Abs(math.Log(t.High)))

	return math.Max(noiseFloor, math.Expm1(bound))
}

// pooled combines independent cases into one geometric-mean log ratio and the 95% distances below and above it,
// adding each case's one-sided distances in quadrature. One case pools to exactly its own interval.
func pooled(cases []timing) (logRatio, below, above float64) {
	for _, t := range cases {
		r := math.Log(t.Ratio)
		logRatio += r
		below += (r - math.Log(t.Low)) * (r - math.Log(t.Low))
		above += (math.Log(t.High) - r) * (math.Log(t.High) - r)
	}
	k := float64(len(cases))

	return logRatio / k, math.Sqrt(below) / k, math.Sqrt(above) / k
}

func (t timing) noise() float64 {
	return max(t.ProbeSpread, t.PairSpread, t.HostSpread)
}

// spread estimates a standard deviation of logs from their interquartile range, so a slow quarter of the series
// shows while one outlier does not.
func spread(logs []float64) float64 {
	sorted := slices.Clone(logs)
	slices.Sort(sorted)

	return math.Expm1((quantile(sorted, 0.75) - quantile(sorted, 0.25)) / 1.349)
}

func quantile(sorted []float64, p float64) float64 {
	h := float64(len(sorted)-1) * p
	low := int(h)
	if low+1 >= len(sorted) {
		return sorted[low]
	}

	return sorted[low] + (h-float64(low))*(sorted[low+1]-sorted[low])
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
