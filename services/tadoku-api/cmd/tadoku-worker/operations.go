package main

import (
	"bufio"
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"os"
	"slices"
	"strconv"
	"strings"
	"text/tabwriter"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/kelseyhightower/envconfig"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/app/worker"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant/alltenants"
)

type operation struct {
	usage string
	run   func(ctx context.Context, args []string, out io.Writer, logger *slog.Logger) error
}

var operations = map[string]operation{
	"inspect": {inspectUsage, func(ctx context.Context, args []string, out io.Writer, _ *slog.Logger) error {
		return inspect(ctx, args, out)
	}},
	"deletions": {deletionsUsage, func(ctx context.Context, args []string, out io.Writer, _ *slog.Logger) error {
		return deletions(ctx, args, out)
	}},
	"replay": {replayUsage, func(ctx context.Context, args []string, _ io.Writer, logger *slog.Logger) error {
		return replay(ctx, args, logger)
	}},
	"unsupported": {unsupportedUsage, func(ctx context.Context, args []string, out io.Writer, _ *slog.Logger) error {
		return unsupported(ctx, args, out)
	}},
	"retire-check": {retireCheckUsage, func(ctx context.Context, args []string, out io.Writer, _ *slog.Logger) error {
		return retireCheck(ctx, args, out)
	}},
}

// command runs the operator subcommand args[0]; -h or --help after it prints the procedure it replaces.
func command(ctx context.Context, args []string, out io.Writer, logger *slog.Logger) error {
	if args[0] == "-h" || args[0] == "--help" || args[0] == "help" {
		fmt.Fprint(out, overviewUsage+"\nIt reads these environment variables:\n")
		table := tabwriter.NewWriter(out, 1, 0, 4, ' ', 0)
		if err := envconfig.Usagef("WORKER", &config{}, table, envconfig.DefaultTableFormat); err != nil {
			return err
		}
		if err := table.Flush(); err != nil {
			return err
		}
		_, err := fmt.Fprintln(out, postgresconfig.Usage("WORKER_POSTGRES"))
		return err
	}
	op, ok := operations[args[0]]
	if !ok {
		return errors.New(firstLine(overviewUsage))
	}
	err := op.run(ctx, args[1:], out, logger)
	if errors.Is(err, flag.ErrHelp) {
		_, err = fmt.Fprint(out, op.usage)
	}
	return err
}

func firstLine(usage string) string {
	line, _, _ := strings.Cut(usage, "\n")
	return line
}

func newFlags(name string) *flag.FlagSet {
	flags := flag.NewFlagSet(name, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	return flags
}

func openOperatorPool(ctx context.Context, name string) (*pgxpool.Pool, error) {
	config, err := postgresconfig.Load("WORKER_POSTGRES", "WORKER_POSTGRES_URL")
	if err != nil {
		return nil, err
	}
	openCtx, stop := context.WithTimeout(ctx, 3*time.Second)
	defer stop()
	pool, err := postgres.Open(openCtx, config.WithApplicationName("tadoku-worker-"+name).URL(), 1)
	if err != nil {
		return nil, fmt.Errorf("open %s postgres: %s", name, config.Redact(err))
	}
	return pool, nil
}

// readOnly runs work in one read-only transaction scoped by ctx's tenant or all-tenants setting, after checking
// that row-level security applies to the connected role.
func readOnly(ctx context.Context, name string, work func(postgres.TxContext, *pgxpool.Pool) error) error {
	pool, err := openOperatorPool(ctx, name)
	if err != nil {
		return err
	}
	defer pool.Close()
	return postgres.RunReadOnly(ctx, pool, func(tx postgres.TxContext) error {
		if err := jobqueue.NewService(jobqueue.NewRepository(pool)).RequireRowSecurity(tx); err != nil {
			return err
		}
		return work(tx, pool)
	})
}

func tenantContext(ctx context.Context, raw string) (context.Context, error) {
	key, err := tenant.Parse(raw)
	if err != nil {
		return nil, fmt.Errorf("--tenant: %w", err)
	}
	return tenant.WithKey(ctx, key), nil
}

func inspect(ctx context.Context, args []string, out io.Writer) error {
	flags := newFlags("inspect")
	rawTenant := flags.String("tenant", "", "")
	all := flags.Bool("all-tenants", false, "")
	filter := flags.String("type", "", "")
	jobID := flags.Int64("id", 0, "")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 || (*rawTenant == "") == !*all || *jobID < 0 || (*jobID != 0 && *filter != "") {
		return errors.New(firstLine(inspectUsage))
	}
	if *all {
		ctx = alltenants.With(ctx)
	} else {
		var err error
		if ctx, err = tenantContext(ctx, *rawTenant); err != nil {
			return err
		}
	}

	return readOnly(ctx, "inspect", func(tx postgres.TxContext, pool *pgxpool.Pool) error {
		queue := jobqueue.NewService(jobqueue.NewRepository(pool))
		table := tabwriter.NewWriter(out, 0, 4, 2, ' ', 0)
		var listed []jobqueue.JobDetail
		var err error
		if *jobID != 0 {
			listed, err = queue.Find(tx, *jobID)
		} else {
			var counts []jobqueue.JobCount
			if counts, err = queue.Counts(tx, *filter); err != nil {
				return err
			}
			fmt.Fprintln(table, "TENANT\tTYPE\tSTATE\tJOBS")
			for _, count := range counts {
				fmt.Fprintf(table, "%s\t%s\t%s\t%d\n", count.Tenant, count.Type, count.State, count.Jobs)
			}
			if *filter != "" {
				listed, err = queue.Outstanding(tx, *filter)
			}
		}
		if err != nil {
			return err
		}
		if *jobID != 0 || *filter != "" {
			fmt.Fprintln(table, "\nID\tTENANT\tTYPE\tSTATE\tATTEMPTS\tNEXT_ATTEMPT\tLEASE_EXPIRES\tFAILED\t"+
				"LAST_ERROR\tREPLAY_OF\tPAYLOAD")
			for _, job := range listed {
				fmt.Fprintf(table, "%d\t%s\t%s\t%s\t%d\t%s\t%s\t%s\t%s\t%s\t%s\n",
					job.ID, job.Tenant, job.Type, job.State, job.Attempts, instant(job.NextAttemptAt),
					instant(job.LeaseExpiresAt), instant(job.FailedAt), text(job.LastError), number(job.ReplayOf),
					job.Payload)
			}
		}
		return table.Flush()
	})
}

func deletions(ctx context.Context, args []string, out io.Writer) error {
	flags := newFlags("deletions")
	rawTenant := flags.String("tenant", "", "")
	rawAccount := flags.String("account", "", "")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 || *rawTenant == "" {
		return errors.New(firstLine(deletionsUsage))
	}
	ctx, err := tenantContext(ctx, *rawTenant)
	if err != nil {
		return err
	}
	var account *uuid.UUID
	if *rawAccount != "" {
		id, err := uuid.Parse(*rawAccount)
		if err != nil {
			return fmt.Errorf("--account: %w", err)
		}
		account = &id
	}

	return readOnly(ctx, "deletions", func(tx postgres.TxContext, pool *pgxpool.Pool) error {
		filed, err := profile.NewService(profile.NewRepository(pool), identity.NewReader(pool)).Deletions(tx, account)
		if err != nil {
			return err
		}
		table := tabwriter.NewWriter(out, 0, 4, 2, ' ', 0)
		fmt.Fprintln(table, "ACCOUNT\tLOCKED\tDELETED\tJOB\tSTATE\tATTEMPTS\tLAST_ERROR\tREPLAY_OF")
		for _, deletion := range filed {
			job := deletion.Job
			if job == nil {
				job = &profile.DeletionJob{}
			}
			fmt.Fprintf(table, "%s\t%s\t%s\t%s\t%s\t%d\t%s\t%s\n",
				deletion.UserID, instant(&deletion.LockedAt), instant(deletion.Deleted), number(nonZero(job.ID)),
				orDash(job.State), job.Attempts, text(job.LastError), number(job.ReplayOf))
		}
		if account != nil {
			events, err := audit.NewService(audit.NewRepository(pool)).DeletionEvents(tx, *account)
			if err != nil {
				return err
			}
			fmt.Fprintln(table, "\nACTOR\tACTION\tAT\tMETADATA\tDESCRIPTION")
			for _, event := range events {
				fmt.Fprintf(table, "%s\t%s\t%s\t%s\t%s\n",
					event.ActorID, event.Action, instant(&event.CreatedAt), event.Metadata, text(event.Description))
			}
		}
		return table.Flush()
	})
}

func replay(ctx context.Context, args []string, logger *slog.Logger) error {
	flags := newFlags("replay")
	rawTenant := flags.String("tenant", "", "")
	id := flags.Int64("id", 0, "")
	actor := flags.String("actor", "", "")
	reason := flags.String("reason", "", "")
	wait := flags.Duration("wait", 0, "")
	if err := flags.Parse(args); err != nil {
		return fmt.Errorf("parse replay flags: %w", err)
	}
	if flags.NArg() != 0 || *id < 1 || strings.TrimSpace(*actor) == "" || strings.TrimSpace(*reason) == "" ||
		*wait < 0 {
		return errors.New(firstLine(replayUsage))
	}
	key, err := tenant.Parse(*rawTenant)
	if err != nil {
		return fmt.Errorf("replay --tenant: %w", err)
	}
	ctx = tenant.WithKey(ctx, key)

	pool, err := openOperatorPool(ctx, "replay")
	if err != nil {
		return err
	}
	defer pool.Close()
	queue := jobqueue.NewService(jobqueue.NewRepository(pool))
	if err := queue.RequireRowSecurity(ctx); err != nil {
		return err
	}
	newID, err := worker.Replay(ctx, pool, queue, *id, *actor, *reason)
	if err != nil {
		return fmt.Errorf("replay job %d in tenant %s: %w", *id, key, err)
	}
	logger.InfoContext(ctx, "job replayed", "source_job_id", *id, "job_id", newID)
	if *wait == 0 {
		return nil
	}
	return awaitOutcome(ctx, queue, newID, *wait, logger)
}

// awaitOutcome polls job id until it completes, fails, or wait ends; a completion after the deadline still fails.
func awaitOutcome(
	ctx context.Context,
	queue *jobqueue.Service,
	id int64,
	wait time.Duration,
	logger *slog.Logger,
) error {
	waitCtx, cancel := context.WithTimeout(ctx, wait)
	defer cancel()
	state := "pending"
	for {
		outcome, err := queue.Outcome(waitCtx, id)
		switch {
		case waitCtx.Err() != nil:
			return fmt.Errorf("replayed job %d is still %s after %s", id, state, wait)
		case err != nil:
			return fmt.Errorf("read replayed job %d: %w", id, err)
		case outcome.State == "completed":
			logger.InfoContext(ctx, "replayed job completed", "job_id", id)
			return nil
		case outcome.State == "failed":
			code := outcome.LastError
			return fmt.Errorf("replayed job %d failed with %s", id, code)
		}
		state = outcome.State
		select {
		case <-waitCtx.Done():
		case <-time.After(500 * time.Millisecond):
		}
	}
}

func unsupported(ctx context.Context, args []string, out io.Writer) error {
	flags := newFlags("unsupported")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New(firstLine(unsupportedUsage))
	}
	cfg, err := loadConfig()
	if err != nil {
		return err
	}
	if len(cfg.scopes) != 1 {
		return errors.New("unsupported requires a single worker scope")
	}
	ctx, err = cfg.scopes[0].Context(ctx)
	if err != nil {
		return err
	}
	registered, err := worker.RegisteredTypes()
	if err != nil {
		return err
	}

	return readOnly(ctx, "unsupported", func(tx postgres.TxContext, pool *pgxpool.Pool) error {
		stats, err := jobqueue.NewService(jobqueue.NewRepository(pool)).UnsupportedStats(tx, registered)
		if err != nil {
			return err
		}
		fmt.Fprintf(out, "unsupported jobs: %d pending, %d running, %d failed\n", stats.Pending, stats.Running,
			stats.Failed)
		if stats.Pending+stats.Running > 0 {
			return fmt.Errorf(
				"%d pending and %d running jobs have a type this worker does not register",
				stats.Pending,
				stats.Running,
			)
		}
		return nil
	})
}

func retireCheck(ctx context.Context, args []string, out io.Writer) error {
	flags := newFlags("retire-check")
	typ := flags.String("type", "", "")
	decisionsPath := flags.String("decisions", "", "")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 || *typ == "" {
		return errors.New(firstLine(retireCheckUsage))
	}
	registered, err := worker.RegisteredTypes()
	if err != nil {
		return err
	}
	if !slices.Contains(registered, jobs.Type(*typ)) {
		return fmt.Errorf("this worker does not register %s; check the type name", *typ)
	}
	decided := map[int64]string{}
	if *decisionsPath != "" {
		if decided, err = readDecisions(*decisionsPath); err != nil {
			return err
		}
	}

	return readOnly(alltenants.With(ctx), "retire-check", func(tx postgres.TxContext, pool *pgxpool.Pool) error {
		blockers, err := jobqueue.NewService(jobqueue.NewRepository(pool)).RetirementBlockers(tx, jobs.Type(*typ))
		if err != nil {
			return err
		}
		table := tabwriter.NewWriter(out, 0, 4, 2, ' ', 0)
		fmt.Fprintln(table, "ID\tTENANT\tSTATE\tDECISION\tLAST_ERROR")
		remaining := 0
		for _, blocker := range blockers {
			decision := "-"
			if reason, ok := decided[blocker.ID]; ok && blocker.State == "failed" {
				decision = "no-replay: " + reason
			} else {
				remaining++
			}
			fmt.Fprintf(table, "%d\t%s\t%s\t%s\t%s\n",
				blocker.ID, blocker.Tenant, blocker.State, decision, text(blocker.LastError))
		}
		if err := table.Flush(); err != nil {
			return err
		}
		if remaining > 0 {
			return fmt.Errorf("%s cannot be retired: %d jobs are pending, running or failed without a decision",
				*typ, remaining)
		}
		fmt.Fprintf(out, "%s is drained in every tenant and every replayable failure is decided\n", *typ)
		return nil
	})
}

// readDecisions reads "<job id> <reason>" lines from path, or standard input for "-"; blank lines and lines
// starting with # are skipped.
func readDecisions(path string) (map[int64]string, error) {
	input := os.Stdin
	if path != "-" {
		file, err := os.Open(path)
		if err != nil {
			return nil, fmt.Errorf("--decisions: %w", err)
		}
		defer file.Close()
		input = file
	}
	decided := map[int64]string{}
	scanner := bufio.NewScanner(input)
	for number := 1; scanner.Scan(); number++ {
		line := strings.TrimSpace(scanner.Text())
		if line == "" || strings.HasPrefix(line, "#") {
			continue
		}
		rawID, reason, _ := strings.Cut(line, " ")
		id, err := strconv.ParseInt(rawID, 10, 64)
		if err != nil || strings.TrimSpace(reason) == "" {
			return nil, fmt.Errorf("--decisions line %d: want \"<job id> <reason>\", got %q", number, line)
		}
		if _, ok := decided[id]; ok {
			return nil, fmt.Errorf("--decisions line %d: job %d is already decided; keep one reason", number, id)
		}
		decided[id] = strings.TrimSpace(reason)
	}
	if err := scanner.Err(); err != nil {
		return nil, fmt.Errorf("--decisions: %w", err)
	}
	return decided, nil
}

func instant(value *time.Time) string {
	if value == nil {
		return "-"
	}
	return value.UTC().Format(time.RFC3339)
}

func text(value *string) string {
	if value == nil {
		return "-"
	}
	return orDash(*value)
}

func orDash(value string) string {
	if value == "" {
		return "-"
	}
	return value
}

func number(value *int64) string {
	if value == nil {
		return "-"
	}
	return strconv.FormatInt(*value, 10)
}

func nonZero(value int64) *int64 {
	if value == 0 {
		return nil
	}
	return &value
}
