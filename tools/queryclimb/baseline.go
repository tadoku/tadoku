package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"math"
	"os"
	"os/exec"
	"runtime"
	"slices"
	"strconv"
	"strings"
	"time"

	"github.com/jackc/pgx/v5"
)

type latency struct {
	Query           string       `json:"query"`
	Case            string       `json:"case"`
	Error           string       `json:"error,omitempty"`
	Baseline        []float64    `json:"baseline_ms"`
	Candidate       []float64    `json:"candidate_ms"`
	InRunProbe      []float64    `json:"in_run_probe_ms"`
	MedianBaseline  float64      `json:"median_baseline_ms"`
	MedianCandidate float64      `json:"median_candidate_ms"`
	Noise           float64      `json:"noise"`
	Executions      int          `json:"executions_per_batch"`
	CandidateExecs  int          `json:"candidate_executions_per_batch"`
	Probe           [2][]float64 `json:"probe_ms"`
	AA              bool         `json:"aa_control"`
}

func machineQuiet() error {
	b, err := os.ReadFile("/proc/loadavg")
	if err != nil {
		return err
	}
	fields := strings.Fields(string(b))
	load, err := strconv.ParseFloat(fields[0], 64)
	if err != nil {
		return err
	}
	ceiling := math.Max(2, float64(runtime.NumCPU())/2)
	if load > ceiling {
		return fmt.Errorf("machine load %.2f exceeds timing ceiling %.2f; retry later", load, ceiling)
	}

	entries, err := os.ReadDir("/proc")
	if err != nil {
		return err
	}
	ancestors := ancestorPIDs()
	for _, entry := range entries {
		pid, err := strconv.Atoi(entry.Name())
		if err != nil {
			continue
		}
		cmd, err := os.ReadFile("/proc/" + entry.Name() + "/cmdline")
		if err != nil || len(cmd) == 0 {
			continue
		}
		argv := strings.Split(strings.TrimRight(string(cmd), "\x00"), "\x00")
		if heavy := blockingProcess(pid, argv, ancestors); heavy != "" {
			return fmt.Errorf("timing blocked by process %s (%s)", entry.Name(), heavy)
		}
	}
	return nil
}

func baseline(ctx context.Context, root string, args []string) error {
	flags := flag.NewFlagSet("baseline", flag.ContinueOnError)
	database := flags.String("name", "qc_schema", "baseline database")
	candidateDB := flags.String("candidate-name", "", "candidate database; default is A/A")
	candidateRoot := flags.String("candidate-root", "", "candidate SQL checkout; default is A/A")
	casesPath := flags.String("cases", "", "case definitions")
	iterations := flags.Int("iterations", 0, "executions per batch; zero sizes each case to --batch-ms")
	batchMS := flags.Float64("batch-ms", defaultBatchMS, "target batch duration in ms when --iterations is zero")
	batches := flags.Int("batches", defaultBatches, "alternating batches per side; minimum 15")
	outputPath := flags.String("output", "", "retain each completed case even if a later case fails")
	pageOracles := flags.String("page-oracles", "", "baseline legal-page oracle file for this scale")
	if err := parseFlags(flags, args); err != nil {
		return err
	}
	if _, err := os.Lstat(*outputPath); *outputPath != "" && err == nil {
		return fmt.Errorf("%s already exists; keep earlier raw results and write this run to a new file", *outputPath)
	}
	if err := validateTiming(*batches, *iterations, *batchMS); err != nil {
		return err
	}
	if *candidateRoot == "" {
		*candidateRoot = root
	}
	if *candidateDB == "" {
		*candidateDB = *database
	}
	if err := requireMainBaselineFor(ctx, root, *candidateRoot); err != nil {
		return err
	}
	results, err := collectBaseline(
		ctx,
		root,
		*candidateRoot,
		*database,
		*candidateDB,
		*casesPath,
		*iterations,
		*batchMS,
		*batches,
		*outputPath,
		*pageOracles,
	)
	if err != nil {
		return err
	}
	return output(results)
}

// collectBaseline skips incomparable cases and returns their errors after timing the rest. A timing failure
// stops the run and keeps its raw samples. A read candidate gets its own execution count, because the baseline's
// would leave a much faster one's batch too short to time. Writes share one, because each rolled-back execution
// leaves dead rows behind.
func collectBaseline(
	ctx context.Context,
	root, candidateRoot, database, candidateDB, casesPath string,
	iterations int,
	batchMS float64,
	batches int,
	outputPath, pageOracles string,
) (results []latency, err error) {
	cases, err := readCases(casesPath)
	if err != nil {
		return nil, err
	}
	qualification, err := readQualifications(pageOracles, "", "", false)
	if err != nil {
		return nil, err
	}
	for _, c := range cases {
		if _, page := qualification.pages["0/"+c.Query+"/"+c.Name]; c.IncludeRows && !page {
			return nil, fmt.Errorf("%s/%s: include_rows is only for inspection cases that need page evidence; "+
				"remove it from timed cases", c.Query, c.Name)
		}
	}
	queries, err := inventory(root)
	if err != nil {
		return nil, err
	}
	candidates, err := inventory(candidateRoot)
	if err != nil {
		return nil, err
	}
	if err := machineQuiet(); err != nil {
		return nil, err
	}
	admin, err := connect(ctx, localDSN, "postgres", "postgres")
	if err != nil {
		return nil, err
	}
	defer admin.Close(ctx)

	sameInput := root == candidateRoot && database == candidateDB
	suffix := digest(fmt.Sprintf("%s/%s/%d", database, casesPath, time.Now().UnixNano()))[:16]
	probeDB := "qc_attempt_probe_" + suffix
	cleanup := []string{}
	defer func() {
		for _, name := range cleanup {
			if err := dropAttemptClone(context.WithoutCancel(ctx), name); err != nil {
				fmt.Fprintln(os.Stderr, "retained measurement clone:", err)
			}
		}
	}()
	if err := clone(ctx, database, probeDB); err != nil {
		return nil, err
	}
	cleanup = append(cleanup, probeDB)
	if database == candidateDB {
		original := database
		plan, err := planBranchMigrations(ctx, root, candidateRoot, original)
		if err != nil {
			return nil, err
		}
		database, candidateDB = "qc_attempt_aa_"+suffix, "qc_attempt_ab_"+suffix
		for _, name := range []string{database, candidateDB} {
			if err := clone(ctx, original, name); err != nil {
				return nil, err
			}
			cleanup = append(cleanup, name)
		}
		if err := plan.applyToBranchClone(ctx, candidateDB); err != nil {
			return nil, err
		}
		for key, oracle := range qualification.pages {
			if oracle.Database == original {
				oracle.Database = database
				qualification.pages[key] = oracle
			}
		}
		fmt.Fprintf(os.Stderr, "measurement clones: source=%s baseline=%s candidate=%s probe=%s\n",
			original, database, candidateDB, probeDB)
	}
	if _, err := admin.Exec(ctx, "checkpoint"); err != nil {
		return nil, err
	}
	connections := []*pgx.Conn{}
	for _, db := range []string{database, candidateDB, probeDB} {
		conn, err := connect(ctx, localDSN, db, "tadoku")
		if err != nil {
			return nil, err
		}
		defer conn.Close(ctx)
		connections = append(connections, conn)
	}
	results = []latency{}
	var caseErrors []error
	defer func() {
		if len(caseErrors) > 0 {
			err = errors.Join(append(caseErrors, err)...)
		}
	}()
	record := func(result latency) error {
		results = append(results, result)
		if outputPath != "" {
			return writeJSON(outputPath, results)
		}
		return nil
	}
	skip := func(c caseSpec, reason string) error {
		caseErrors = append(caseErrors, fmt.Errorf("%s/%s: %s", c.Query, c.Name, reason))
		return record(latency{Query: c.Query, Case: c.Name, AA: sameInput, Error: reason})
	}
casesLoop:
	for _, c := range cases {
		a, err := findQuery(queries, c.Query)
		if err != nil {
			if err := skip(c, "query missing from baseline"); err != nil {
				return nil, err
			}
			continue
		}
		b, err := findQuery(candidates, c.Query)
		if err != nil {
			if err := skip(c, "query missing from candidate"); err != nil {
				return nil, err
			}
			continue
		}
		caseIterations := [3]int{iterations, iterations, iterations}
		queryIDs := make([]int64, 3)
		var baselineSample metrics
		for i, q := range []query{a, b, a} {
			spec := c
			if i == 1 {
				spec.EmptyEdge = true
			}
			sample, err := measure(ctx, connections[i], q, spec)
			if err != nil {
				return nil, err
			}
			queryIDs[i] = sample.QueryID
			if i == 0 {
				baselineSample = sample
			}
			if i == 1 {
				key := "0/" + c.Query + "/" + c.Name
				if _, hasOracle := qualification.pages[key]; hasOracle {
					if err := qualification.page(key, baselineSample, sample); err != nil {
						return nil, fmt.Errorf("legal page before timing: %w", err)
					}
				} else if sample.Fingerprint != baselineSample.Fingerprint {
					if err := skip(c, "baseline and candidate results differ"); err != nil {
						return nil, err
					}
					continue casesLoop
				}
			}
			if iterations == 0 {
				var plan []map[string]any
				if err := json.Unmarshal(sample.Plan, &plan); err != nil {
					return nil, err
				}
				elapsed, _ := plan[0]["Execution Time"].(float64)
				caseIterations[i] = chooseIterations(elapsed, batchMS, 0)
			}
		}
		writeSide := [3]bool{a.Write, b.Write, a.Write}
		if iterations == 0 {
			for _, side := range []int{2, 1} {
				if side == 1 && (sameInput || a.Write) {
					caseIterations[1] = caseIterations[2]
					break
				}
				pilot, err := timedBatch(
					ctx,
					admin,
					connections[side],
					c,
					writeSide[side],
					caseIterations[side],
					queryIDs[side],
				)
				if err != nil {
					return nil, err
				}
				caseIterations[side] = chooseIterations(pilot, batchMS, 0)
			}
			caseIterations[0] = caseIterations[2]
		}
		fmt.Fprintf(os.Stderr, "case %s/%s: %d baseline and %d candidate executions per batch\n",
			c.Query, c.Name, caseIterations[0], caseIterations[1])

		for warm := 0; warm < 2; warm++ {
			for side := 0; side < 3; side++ {
				_, err := timedBatch(
					ctx,
					admin,
					connections[side],
					c,
					writeSide[side],
					caseIterations[side],
					queryIDs[side],
				)
				if err != nil {
					return nil, err
				}
			}
		}

		probe := [2][]float64{}
		for n := 0; n < probePairs; n++ {
			for side := 0; side < 2; side++ {
				ms, err := timedBatch(ctx, admin, connections[2], c, a.Write, caseIterations[2], queryIDs[2])
				if err != nil {
					return nil, err
				}
				probe[side] = append(probe[side], ms)
			}
		}
		probeNoise := spread(pairedLogRatios(probe[0], probe[1]))
		result := latency{
			Query:          c.Query,
			Case:           c.Name,
			Noise:          probeNoise,
			Executions:     caseIterations[0],
			CandidateExecs: caseIterations[1],
			Probe:          probe,
			AA:             sameInput,
		}
		keep := func(err error) ([]latency, error) {
			return nil, errors.Join(err, record(result))
		}
		if probeNoise > noiseCeiling {
			raw, _ := json.Marshal(probe)
			fmt.Fprintf(os.Stderr, "noise probe samples (ms): %s\n", raw)
			return keep(fmt.Errorf(
				"%s/%s: noise probe spread %.2f%% exceeds %.0f%%; retry later",
				c.Query,
				c.Name,
				probeNoise*100,
				noiseCeiling*100,
			))
		}

		for n := 0; n < batches; n++ {
			order := [2]int{0, 1}
			if n%2 == 1 {
				order = [2]int{1, 0}
			}
			var pair [2]float64
			for _, side := range order {
				ms, err := timedBatch(
					ctx,
					admin,
					connections[side],
					c,
					writeSide[side],
					caseIterations[side],
					queryIDs[side],
				)
				if err != nil {
					return keep(err)
				}
				pair[side] = ms
			}
			inRunProbe, err := timedBatch(ctx, admin, connections[2], c, a.Write, caseIterations[2], queryIDs[2])
			if err != nil {
				return keep(err)
			}
			result.Baseline = append(result.Baseline, pair[0])
			result.Candidate = append(result.Candidate, pair[1])
			result.InRunProbe = append(result.InRunProbe, inRunProbe)
		}
		result.MedianBaseline, result.MedianCandidate = median(result.Baseline), median(result.Candidate)
		judged, err := judge(result)
		if err != nil {
			return keep(err)
		}

		result.Noise = judged.noise()
		if err := judged.unhealthy(); err != nil {
			raw, _ := json.Marshal(result)
			fmt.Fprintf(os.Stderr, "noisy timing result: %s\n", raw)
			return keep(fmt.Errorf("%s/%s: %w; retry later", c.Query, c.Name, err))
		}
		if result.AA && judged.margin() > noiseCeiling {
			return keep(fmt.Errorf(
				"%s/%s: A/A bias bound %.2f%% exceeds %.0f%%; retry later",
				c.Query,
				c.Name,
				judged.margin()*100,
				noiseCeiling*100,
			))
		}
		if err := record(result); err != nil {
			return nil, err
		}
	}
	return results, nil
}

// timedBatch times a batch after untimed executions have brought the clone's own pages back into shared_buffers. The
// other clones' batches evict them, so without this a batch's first executions measure how long ago the clone last ran.
// They stop once one reads nothing, or three in a row read about the same, as a query that never fits does. Two are not
// enough: a query that fits can read as much twice while its pages still load. Five bound a query whose reads keep
// changing.
func timedBatch(
	ctx context.Context,
	admin, conn *pgx.Conn,
	c caseSpec,
	write bool,
	iterations int,
	queryID int64,
) (float64, error) {
	previous, alike := int64(0), 0
	for range 5 {
		_, read, err := runBatch(ctx, admin, conn, c, write, 1, queryID)
		if err != nil {
			return 0, err
		}
		if math.Abs(float64(read-previous)) < 0.05*float64(read) {
			alike++
		} else {
			alike = 0
		}
		if read == 0 || alike == 2 {
			break
		}
		previous = read
	}
	if err := machineQuiet(); err != nil {
		return 0, err
	}
	elapsed, _, err := runBatch(ctx, admin, conn, c, write, iterations, queryID)
	return elapsed, err
}

// runBatch returns the mean execution time in ms and the blocks read from outside shared_buffers.
func runBatch(
	ctx context.Context,
	admin, conn *pgx.Conn,
	c caseSpec,
	write bool,
	iterations int,
	queryID int64,
) (float64, int64, error) {
	if _, err := admin.Exec(ctx, "select pg_stat_statements_reset()"); err != nil {
		return 0, 0, err
	}
	if write {
		for n := 0; n < iterations; n++ {
			err := scoped(ctx, conn, c.Tenant, func() error { _, _, err := execute(ctx, conn, c); return err })
			if err != nil {
				return 0, 0, err
			}
		}
	} else {
		err := scoped(ctx, conn, c.Tenant, func() error {
			for n := 0; n < iterations; n++ {
				if _, _, err := execute(ctx, conn, c); err != nil {
					return err
				}
			}
			return nil
		})
		if err != nil {
			return 0, 0, err
		}
	}
	var elapsed float64
	var calls, read int64
	err := admin.QueryRow(ctx, `select coalesce(sum(total_exec_time), 0), coalesce(sum(calls), 0)::bigint,
        coalesce(sum(shared_blks_read), 0)::bigint
      from pg_stat_statements
      where userid = (select oid from pg_roles where rolname = 'tadoku')
        and dbid = (select oid from pg_database where datname = $1)
        and queryid = $2 and toplevel`, conn.Config().Database, queryID).Scan(&elapsed, &calls, &read)
	if err != nil {
		return 0, 0, err
	}
	if calls != int64(iterations) {
		return 0, 0, fmt.Errorf("pg_stat_statements calls: got %d, want %d", calls, iterations)
	}
	return elapsed / float64(calls), read, nil
}

func median(values []float64) float64 {
	sorted := slices.Clone(values)
	slices.Sort(sorted)
	middle := len(sorted) / 2
	if len(sorted)%2 == 0 {
		return (sorted[middle-1] + sorted[middle]) / 2
	}
	return sorted[middle]
}

func sqlcCheck(ctx context.Context, root string) error {
	before, err := generatedInterface(root)
	if err != nil {
		return err
	}
	if err := shell(ctx, root, "./scripts/generate-sqlc.sh"); err != nil {
		return err
	}
	after, err := generatedInterface(root)
	if err != nil {
		return err
	}
	a, _ := json.Marshal(before)
	b, _ := json.Marshal(after)
	if string(a) != string(b) {
		return errors.New("sqlc changed generated Go outside named query SQL literals")
	}
	cmd := exec.CommandContext(ctx, "git", "diff", "--stat", "--", "services/tadoku-api/generated/sqlc")
	cmd.Dir = root
	cmd.Stdout, cmd.Stderr = os.Stderr, os.Stderr
	return cmd.Run()
}
