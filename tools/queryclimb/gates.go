package main

import (
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"math"
	"os"
	"strings"
)

func gate(args []string) error {
	flags := flag.NewFlagSet("gate", flag.ContinueOnError)
	mode := flags.String("mode", "determinism", "determinism, guard or candidate")
	target := flags.String("target", "", "target query for candidate gate")
	outputPath := flags.String("output", "", "JSON result file; default stdout")
	baselineFiles := flags.String("baseline", "", "comma-separated baseline metrics files")
	candidateFiles := flags.String("candidate", "", "comma-separated candidate metrics files")
	aaFiles := flags.String("aa-calibration", "", "raw A/A calibration files, one per scale; required for candidate mode")
	latencyFiles := flags.String("latency", "", "comma-separated paired latency files")
	pageFiles := flags.String("page-oracles", "", "baseline legal-page oracles, one file per scale")
	proofFiles := flags.String("buffer-proof", "", "checked unchanged-input proofs for documented buffer variance")
	if err := parseFlags(flags, args); err != nil {
		return err
	}
	if *mode != "determinism" && *mode != "candidate" && *mode != "guard" {
		return errors.New("invalid gate mode")
	}
	a, err := metricFiles(*baselineFiles)
	if err != nil {
		return err
	}
	b, err := metricFiles(*candidateFiles)
	if err != nil {
		return err
	}
	qualification, err := readQualifications(*pageFiles, *proofFiles, *target, *mode == "determinism")
	if err != nil {
		return err
	}
	replacements := []string{}
	failures := []string{}
	if len(a) != len(b) {
		failures = append(failures, "coverage differs")
	}
	for key, original := range a {
		candidate, ok := b[key]
		if !ok {
			failures = append(failures, key+": missing")
			continue
		}
		if _, hasOracle := qualification.pages[key]; hasOracle {
			if err := qualification.page(key, original, candidate); err != nil {
				failures = append(failures, key+": legal-page check: "+err.Error())
			} else {
				replacements = append(replacements, key+": exact legal boundary-page multiset")
			}
		} else if candidate.Fingerprint != original.Fingerprint {
			failures = append(failures, key+": fingerprint mismatch")
		}
		buffersDiffer := candidate.SharedBuffers != original.SharedBuffers || candidate.TempBuffers != original.TempBuffers
		if *mode == "determinism" {
			if candidate.RowsProcessed != original.RowsProcessed || candidate.PlanHash != original.PlanHash ||
				candidate.CustomPlans != original.CustomPlans || candidate.GenericPlans != original.GenericPlans {
				failures = append(failures, key+": deterministic metrics differ")
			}
			if buffersDiffer {
				if err := qualification.buffers(key, original, candidate, *mode == "determinism"); err != nil {
					failures = append(failures, key+": buffers differ: "+err.Error())
				} else {
					replacements = append(replacements, key+": unchanged-input and full estimated-plan identity")
				}
			}
		} else {
			if candidate.RowsProcessed > original.RowsProcessed {
				failures = append(failures, key+": rows processed increased")
			}
			buffersIncreased := candidate.SharedBuffers > original.SharedBuffers || candidate.TempBuffers > original.TempBuffers
			if original.Query != *target && buffersIncreased {
				if err := qualification.buffers(key, original, candidate, *mode == "determinism"); err != nil {
					failures = append(failures, key+": global buffers increased: "+err.Error())
				} else {
					replacements = append(replacements, key+": unchanged-input and full estimated-plan identity")
				}
			}
		}
	}
	ratio, upper, total, margin := 1.0, 1.0, 1.0, noiseFloor
	if *mode == "candidate" {
		if *target == "" || *latencyFiles == "" || *aaFiles == "" {
			return errors.New("candidate gate needs target, paired latency files and aa-calibration")
		}
		if len(strings.Split(*aaFiles, ",")) != len(strings.Split(*baselineFiles, ",")) {
			return errors.New("A/A calibration needs one file per measured scale")
		}
		margins, aaMargin, err := aaCalibration(*aaFiles, *target, a)
		if err != nil {
			return err
		}
		margin = aaMargin
		cases := []timing{}
		logTotal := 0.0
		seen := map[string]bool{}
		for scale, path := range strings.Split(*latencyFiles, ",") {
			var samples []latency
			if err := readJSON(path, &samples); err != nil {
				return err
			}
			for _, sample := range samples {
				if sample.Query != *target {
					return errors.New("latency includes wrong target")
				}
				key := fmt.Sprintf("%d/%s/%s", scale, sample.Query, sample.Case)
				if seen[key] {
					return fmt.Errorf("duplicate latency %s", key)
				}
				seen[key] = true
				original, exists := a[key]
				if !exists || original.Query != sample.Query {
					return fmt.Errorf("latency has no baseline: %s", key)
				}
				if len(sample.Baseline) < minBatches || len(sample.Candidate) < minBatches {
					return fmt.Errorf("fewer than %d batches", minBatches)
				}
				t, err := judge(sample)
				if err != nil {
					return fmt.Errorf("%s: %w", key, err)
				}

				if err := t.unhealthy(); err != nil {
					failures = append(failures, key+": "+err.Error())
				}
				if t.Low > 1+margins[key] {
					failures = append(failures, key+": case latency regressed")
				}
				if t.Total > max(1, t.High)*(1+margins[key]) {
					failures = append(failures, key+": case total time exceeds its paired interval")
				}
				cases = append(cases, t)
				logTotal += math.Log(t.Total)
			}
		}
		for key, original := range a {
			if original.Query == *target && !seen[key] {
				failures = append(failures, key+": missing latency")
			}
		}
		if len(cases) == 0 {
			return errors.New("no target latency cases")
		}

		logRatio, _, above := pooled(cases)
		ratio, upper = math.Exp(logRatio), math.Exp(logRatio+above)
		total = math.Exp(logTotal / float64(len(cases)))
		if upper >= 1-margin {
			failures = append(failures, fmt.Sprintf(
				"improvement not proven: 95%% upper bound %.4f is not below 1 - %.4f A/A margin",
				upper,
				margin,
			))
		}
		if total >= 1 {
			failures = append(failures, "total time does not improve")
		}
	}
	result := map[string]any{
		"mode":                   *mode,
		"pass":                   len(failures) == 0,
		"cases":                  len(a),
		"latency_ratio":          ratio,
		"latency_ratio_upper":    upper,
		"total_time_ratio":       total,
		"aa_margin":              margin,
		"failures":               failures,
		"assertion_replacements": replacements,
	}
	if *outputPath == "" {
		if err := output(result); err != nil {
			return err
		}
	} else if err := writeJSON(*outputPath, result); err != nil {
		return err
	}

	if len(failures) > 0 {
		return errors.New("gate failed")
	}
	return nil
}

func readJSON(path string, value any) error {
	b, err := os.ReadFile(path)
	if err != nil {
		return err
	}
	return json.Unmarshal(b, value)
}

func metricFiles(paths string) (map[string]metrics, error) {
	all := map[string]metrics{}
	for scale, path := range strings.Split(paths, ",") {
		var samples []metrics
		if err := readJSON(path, &samples); err != nil {
			return nil, err
		}
		for _, sample := range samples {
			key := fmt.Sprintf("%d/%s/%s", scale, sample.Query, sample.Case)
			if _, exists := all[key]; exists {
				return nil, fmt.Errorf("duplicate metric %s", key)
			}
			all[key] = sample
		}
	}
	if len(all) == 0 {
		return nil, errors.New("empty metrics")
	}
	return all, nil
}

// aaCalibration returns each target case's A/A margin and the pooled margin a candidate's geometric mean must clear.
func aaCalibration(paths, target string, baseline map[string]metrics) (map[string]float64, float64, error) {
	margins := map[string]float64{}
	cases := []timing{}
	for scale, path := range strings.Split(paths, ",") {
		var samples []latency
		if err := readJSON(path, &samples); err != nil {
			return nil, 0, err
		}
		for _, sample := range samples {
			key := fmt.Sprintf("%d/%s/%s", scale, sample.Query, sample.Case)
			if _, exists := margins[key]; exists {
				return nil, 0, fmt.Errorf("duplicate A/A calibration: %s", key)
			}
			original, exists := baseline[key]
			if !exists || original.Query != target || sample.Query != target || !sample.AA {
				return nil, 0, fmt.Errorf("A/A calibration does not match a target baseline case: %s", key)
			}
			if len(sample.Baseline) < minBatches || len(sample.Candidate) < minBatches {
				return nil, 0, fmt.Errorf("A/A calibration has fewer than %d batches per side: %s", minBatches, key)
			}
			t, err := judge(sample)
			if err != nil {
				return nil, 0, fmt.Errorf("%s: %w", key, err)
			}
			if err := t.unhealthy(); err != nil {
				return nil, 0, fmt.Errorf("A/A calibration %s: %w", key, err)
			}
			if t.margin() > noiseCeiling {
				return nil, 0, fmt.Errorf(
					"A/A calibration bias bound %.2f%% exceeds %.0f%%: %s",
					t.margin()*100,
					noiseCeiling*100,
					key,
				)
			}
			margins[key] = t.margin()
			cases = append(cases, t)
		}
	}
	for key, original := range baseline {
		if original.Query == target {
			if _, exists := margins[key]; !exists {
				return nil, 0, fmt.Errorf("missing A/A calibration: %s", key)
			}
		}
	}
	if len(cases) == 0 {
		return nil, 0, errors.New("no target A/A calibration cases")
	}
	logRatio, below, above := pooled(cases)
	bound := math.Max(math.Abs(logRatio-below), math.Abs(logRatio+above))

	return margins, math.Max(noiseFloor, math.Expm1(bound)), nil
}
