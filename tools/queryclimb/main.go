package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"os"
	"path/filepath"
	"strings"
	"syscall"
)

func main() {
	if err := run(context.Background(), os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

// run dispatches a command. Commands that measure nothing, such as run.sh's exec lock wrapper, may run the
// checkout's own build.
func run(ctx context.Context, args []string) error {
	flags := flag.NewFlagSet("queryclimb", flag.ContinueOnError)
	root := flags.String("root", ".", "repository to read; never modified except by explicit sqlc command")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() < 1 {
		return errors.New("command required: inventory, init, clone, seed, inspect, baseline, gate, " +
			"page-evidence, isolation, selfcheck, sqlc, attempt, record, dashboard, fidelity, seed-sql or exec")
	}
	rootPath, err := filepath.Abs(*root)
	if err != nil {
		return err
	}
	command := flags.Arg(0)
	if command == "seed-sql" {
		return printSeedScript(flags.Args()[1:])
	}
	if !map[string]bool{
		"exec": true, "inventory": true, "selfcheck": true, "sqlc": true, "dashboard": true,
	}[command] {
		if err := frozenBinary(rootPath); err != nil {
			return err
		}
	}

	lock, err := os.OpenFile("/tmp/tadoku-query-climb.lock", os.O_CREATE|os.O_RDWR, 0600)
	if err != nil {
		return err
	}
	defer lock.Close()
	lockMode := syscall.LOCK_EX
	if command == "dashboard" {
		lockMode |= syscall.LOCK_NB
	}
	if err := syscall.Flock(int(lock.Fd()), lockMode); err != nil {
		return errors.New("another harness operation holds the measurement/build/load lock")
	}
	defer syscall.Flock(int(lock.Fd()), syscall.LOCK_UN)

	rest := flags.Args()[1:]
	switch command {
	case "page-evidence":
		return pageEvidence(ctx, rootPath, rest)
	case "isolation":
		return isolation(ctx, rootPath, rest)
	case "attempt":
		return attempt(ctx, rootPath, rest)
	case "record":
		return recordAttempt(rest)
	case "dashboard":
		return dashboard(rest)
	case "fidelity":
		return fidelity(rest)
	case "gate":
		return gate(rest)
	case "clone":
		if len(rest) != 2 {
			return errors.New("clone requires template and new name")
		}
		return clone(ctx, rest[0], rest[1])
	case "exec":
		if len(rest) == 0 {
			return errors.New("exec requires a command")
		}
		return shell(ctx, rootPath, rest[0], rest[1:]...)
	case "inventory":
		queries, err := inventory(rootPath)
		if err != nil {
			return err
		}
		return output(queries)
	case "init":
		return initialize(ctx, rootPath, rest)
	case "seed":
		return seed(ctx, rest)
	case "inspect":
		return inspect(ctx, rootPath, rest)
	case "baseline":
		return baseline(ctx, rootPath, rest)
	case "selfcheck":
		return selfcheck(ctx, rootPath, rest)
	case "sqlc":
		return sqlcCheck(ctx, rootPath)
	default:
		return fmt.Errorf("unknown command %q", command)
	}
}

func output(value any) error {
	enc := json.NewEncoder(os.Stdout)
	enc.SetIndent("", "  ")
	return enc.Encode(value)
}

var evidenceFlags = map[string]bool{
	"cases": true, "output": true, "page-oracles": true, "aa-calibration": true, "baseline": true,
	"candidate": true, "latency": true, "buffer-proof": true, "calibration": true, "state": true,
	"input": true, "map": true, "metrics": true,
}

// parseFlags keeps evidence outside Git and the binary outside every measured checkout. evidenceFlags name the
// cases, results and reports a command reads or writes; templates are databases.
func parseFlags(flags *flag.FlagSet, args []string) error {
	if err := flags.Parse(args); err != nil {
		return err
	}
	var errs []error
	flags.Visit(func(f *flag.Flag) {
		if f.Name == "candidate-root" {
			errs = append(errs, frozenBinary(f.Value.String()))
		}
		if evidenceFlags[f.Name] {
			for _, path := range strings.Split(f.Value.String(), ",") {
				errs = append(errs, outsideGit(path))
			}
		}
	})
	return errors.Join(errs...)
}

func outsideGit(path string) error {
	abs, err := filepath.Abs(path)
	if err != nil {
		return err
	}
	for dir := abs; ; dir = filepath.Dir(dir) {
		if _, err := os.Lstat(filepath.Join(dir, ".git")); err == nil {
			return fmt.Errorf(
				"%s is inside the Git checkout %s; keep queryclimb cases, results and reports outside Git", path, dir)
		}
		if dir == filepath.Dir(dir) {
			return nil
		}
	}
}

// frozenBinary refuses a binary inside the measured checkout or in the Bazel output it built.
func frozenBinary(root string) error {
	executable, err := os.Executable()
	if err != nil {
		return err
	}
	if executable, err = filepath.EvalSymlinks(executable); err != nil {
		return err
	}
	for _, dir := range []string{root, filepath.Join(root, "bazel-out")} {
		if dir, err = filepath.EvalSymlinks(dir); err != nil {
			continue
		}
		if rel, err := filepath.Rel(dir, executable); err == nil && filepath.IsLocal(rel) {
			return fmt.Errorf("%s was built from %s; run a queryclimb binary frozen outside the measured checkout",
				executable, root)
		}
	}
	return nil
}
