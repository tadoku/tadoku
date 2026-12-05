package main

import (
	"flag"
	"fmt"
	"io"
	"os"
	"path/filepath"

	"github.com/tadoku/tadoku/tools/ci/migrationsafety"
)

func main() {
	os.Exit(run(os.Args[1:], os.Stderr))
}

func run(args []string, stderr io.Writer) int {
	flags := flag.NewFlagSet("migrationsafety", flag.ContinueOnError)
	flags.SetOutput(stderr)
	queriesDir := flags.String("queries", "services/tadoku-api/sql", "directory of the application's SQL queries")
	only := flags.String("only", "", "report only this rule")
	if err := flags.Parse(args); err != nil || flags.NArg() == 0 {
		fmt.Fprintln(stderr, "usage: migrationsafety [-queries dir] [-only rule] <migration.up.sql>...")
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
	failed := false
	for _, path := range flags.Args() {
		sql, err := os.ReadFile(resolve(path))
		if err != nil {
			fmt.Fprintf(stderr, "%s: %v\n", path, err)
			failed = true
			continue
		}
		findings, err := migrationsafety.Check(string(sql), queries)
		if err != nil {
			fmt.Fprintf(stderr, "%s: %v\n", path, err)
			failed = true
			continue
		}
		for _, finding := range findings {
			if *only != "" && finding.Rule != *only {
				continue
			}
			fmt.Fprintf(stderr, "%s:%d: %s: %s\n", path, finding.Line, finding.Rule, finding.Message)
			failed = true
		}
	}
	if failed {
		return 1
	}
	return 0
}
