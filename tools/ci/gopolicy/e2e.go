package main

import (
	"go/ast"
	"slices"
	"strings"
)

var directoryReaders = map[string][]string{
	"os":       {"ReadDir", "DirFS"},
	"filepath": {"Glob", "Walk", "WalkDir"},
	"fs":       {"Glob", "ReadDir", "WalkDir"},
}

var e2eFixtureCheckers = map[string]string{
	"access_level_test.go":     "requireAccessFixture",
	"api_test.go":              "checkKnownCaseFiles",
	"fixture_lint_test.go":     "walkFixtures",
	"fixture_scenario_test.go": "roleSetups",
	"journey_test.go":          "checkJourneyFiles checkStepFiles",
}

// analyzeE2E refuses directory listings (directoryReaders) in services/tadoku-api/e2e: cases come from explicit table
// rows. Only e2eFixtureCheckers, the harness functions that validate the files a row names, may list a directory.
func analyzeE2E(rel string, file *ast.File) []finding {
	name, ok := strings.CutPrefix(rel, "services/tadoku-api/e2e/")
	if !ok || strings.Contains(name, "/") {
		return nil
	}
	allowed := strings.Fields(e2eFixtureCheckers[name])

	var findings []finding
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
			selector, ok := call.Fun.(*ast.SelectorExpr)
			if !ok {
				return true
			}
			pkg, ok := selector.X.(*ast.Ident)
			if ok && slices.Contains(directoryReaders[pkg.Name], selector.Sel.Name) {
				findings = append(findings, finding{
					pos:  call.Pos(),
					rule: "e2e-case-discovery",
					message: "add each case as an explicit table row; only the harness fixture checkers " +
						"(e2eFixtureCheckers in tools/ci/gopolicy/e2e.go) list directories",
				})
			}
			return true
		})
	}
	return findings
}
