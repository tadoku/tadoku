package main

import (
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/tadoku/tadoku/tools/ci/migrationsafety"
)

const usage = `usage: migrationsafety [-queries dir] [-only rule] [-skip rule] <migration.sql>...

Reports risky patterns in forward migrations; each finding names its rule.
CI runs it on changed .up.sql files as the Migration safety check. Locally:
  bazel run //tools/ci/migrationsafety/cmd -- services/tadoku-api/migrations/NNNN_name.up.sql
`

const footer = `It does not query a database or judge table size: change the migration to clear a finding.
When a finding is intended and safe, a required reviewer of the migration-safety-override
environment can approve the run's "Approve migration safety findings" job. The approval
covers every finding on the run, so read them all first.
`

func main() {
	os.Exit(run(os.Args[1:], os.Stderr))
}

func run(args []string, stderr io.Writer) int {
	flags := flag.NewFlagSet("migrationsafety", flag.ContinueOnError)
	flags.SetOutput(stderr)
	queriesDir := flags.String("queries", "services/tadoku-api/sql", "directory of the application's SQL queries")
	only := flags.String("only", "", "report only this rule, plus SQL the check cannot read")
	skip := flags.String("skip", "", "do not report this rule")
	flags.Usage = func() {
		fmt.Fprint(stderr, usage, "\n", footer, "\n")
		flags.PrintDefaults()
	}
	err := flags.Parse(args)
	if errors.Is(err, flag.ErrHelp) {
		return 0
	}
	if err != nil || flags.NArg() == 0 {
		flags.Usage()
		return 2
	}
	resolve := func(path string) string {
		if root := os.Getenv("BUILD_WORKSPACE_DIRECTORY"); root != "" && !filepath.IsAbs(path) {
			return filepath.Join(root, path)
		}
		return path
	}
	queries, err := migrationsafety.LoadQueries(resolve(*queriesDir))
	if err != nil {
		fmt.Fprintf(stderr, "load queries: %v\n", err)
		return 1
	}
	failed, found := false, false
	for _, path := range flags.Args() {
		sql, err := os.ReadFile(resolve(path))
		if err != nil {
			fmt.Fprintf(stderr, "%s: %v\n", path, err)
			failed = true
			continue
		}
		findings, err := migrationsafety.Check(filepath.Base(path), string(sql), queries)
		if err != nil {
			fmt.Fprintf(stderr, "%s: %v\n", path, err)
			failed = true
			continue
		}
		for _, finding := range findings {
			uninspectable := finding.Rule == "unparsed-block" || finding.Rule == "dynamic-sql"
			if !uninspectable && (*only != "" && finding.Rule != *only || finding.Rule == *skip) {
				continue
			}
			fmt.Fprintf(stderr, "%s:%d: %s: %s\n", path, finding.Line, finding.Rule, finding.Message)
			failed, found = true, true
		}
	}
	if found && *only == "" {
		fmt.Fprint(stderr, "\n", footer)
	}
	if failed {
		return 1
	}
	return 0
}
