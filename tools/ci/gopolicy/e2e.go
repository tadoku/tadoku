package main

import (
	"go/ast"
	"path"
	"slices"
	"strconv"
	"strings"
)

var directoryReaders = map[string][]string{
	"os":            {"DirFS"},
	"path/filepath": {"Glob", "Walk", "WalkDir"},
	"io/fs":         {"Glob", "WalkDir"},
}

var directoryListings = []string{"ReadDir", "Readdir", "Readdirnames"}

var e2eFixtureCheckers = map[string]string{
	"access_level_test.go":       "requireAccessFixture",
	"api_test.go":                "checkKnownCaseFiles",
	"contest_log_copies_test.go": "TestContestLogCopyWritersMatchTheManifest",
	"fixture_lint_test.go":       "walkFixtures lintJourneyRegistrations lintSourceBaselineSubjects testSources",
	"fixture_scenario_test.go":   "roleSetups",
	"journey_test.go":            "checkJourneyFiles checkStepFiles",
}

// analyzeE2E refuses directory listings (directoryReaders, and directoryListings on any package or value) in
// services/tadoku-api/e2e: cases come from explicit table rows. Only e2eFixtureCheckers, the harness functions that
// validate the files a row names, may list a directory, and only the fixture lint files may call walkFixtures.
func analyzeE2E(rel string, file *ast.File) []finding {
	name, ok := strings.CutPrefix(rel, "services/tadoku-api/e2e/")
	if !ok || strings.Contains(name, "/") {
		return nil
	}
	allowed := strings.Fields(e2eFixtureCheckers[name])
	lintFile := strings.HasPrefix(name, "fixture_lint") || name == "journey_coverage_test.go"
	imports := map[string]string{}
	for _, spec := range file.Imports {
		importPath, _ := strconv.Unquote(spec.Path.Value)
		local := path.Base(importPath)
		if spec.Name != nil {
			local = spec.Name.Name
		}
		imports[local] = importPath
	}

	var findings []finding
	report := func(call *ast.CallExpr) {
		findings = append(findings, finding{
			pos:  call.Pos(),
			rule: "e2e-case-discovery",
			message: "add each case as an explicit table row; only the harness fixture checkers " +
				"(e2eFixtureCheckers in tools/ci/gopolicy/e2e.go) list directories",
		})
	}
	for _, decl := range file.Decls {
		function, ok := decl.(*ast.FuncDecl)
		if ok && function.Recv == nil && slices.Contains(allowed, function.Name.Name) {
			continue
		}
		ast.Inspect(decl, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			switch fun := call.Fun.(type) {
			case *ast.Ident:
				if fun.Name == "walkFixtures" && !lintFile {
					report(call)
				}
			case *ast.SelectorExpr:
				pkg, ok := fun.X.(*ast.Ident)
				packageReader := ok && pkg.Obj == nil &&
					slices.Contains(directoryReaders[imports[pkg.Name]], fun.Sel.Name)
				if packageReader || slices.Contains(directoryListings, fun.Sel.Name) {
					report(call)
				}
			}
			return true
		})
	}
	return findings
}
