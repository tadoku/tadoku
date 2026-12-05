package main

import (
	"go/ast"
	"go/token"
	"path"
	"strconv"
	"strings"
)

func testHelperSignatures(s *source) {
	for _, decl := range s.file.Decls {
		function, ok := decl.(*ast.FuncDecl)
		if !ok || !function.Name.IsExported() {
			continue
		}
		params := function.Type.Params.List
		for _, param := range params {
			if s.is(param.Type, "testing", "TB", "T", "B") || s.is(starOf(param.Type), "testing", "T", "B") {
				s.report(
					param.Pos(),
					"test-helper",
					"database helpers take a context and return errors; they do not depend on testing",
				)
			}
		}
		if function.Recv == nil && strings.HasPrefix(function.Name.Name, "New") &&
			(len(params) == 0 || !s.is(params[0].Type, "context", "Context")) {
			s.report(function.Pos(), "test-helper", "test helper constructors take a context first")
		}
	}
}

func testRules(s *source) {
	e2e := s.in("e2e/")
	base := path.Base(s.rel)
	for _, spec := range s.file.Imports {
		if importPath, _ := strconv.Unquote(spec.Path.Value); importPath == apiModule+"internal/testpostgres" &&
			s.in("features/") && !strings.HasSuffix(base, "_repository_test.go") {
			s.report(
				spec.Pos(),
				"database-test",
				"database tests exercise the repository directly in a *_repository_test.go file",
			)
		}
	}
	fliptAliases(s)
	for _, decl := range s.file.Decls {
		function, ok := decl.(*ast.FuncDecl)
		if !ok || function.Body == nil {
			continue
		}
		if e2e && function.Name.Name == "TestMain" {
			ast.Inspect(function.Body, func(node ast.Node) bool {
				selector, ok := node.(*ast.SelectorExpr)
				if ok && s.is(selector, apiModule+"internal/timex", "TheWorld") {
					s.report(
						node.Pos(),
						"suite-clock",
						"fix business time per request with timex.WithClock or a TheWorld scope",
					)
				}
				return true
			})
		}
		scenarioParallel(s, function)
		serialMutations(s, function)
		reported := bubbles(s, function, e2e)
		if e2e {
			harnessRules(s, function, reported)
		}
		for _, statement := range function.Body.List {
			if deferred, ok := statement.(*ast.DeferStmt); ok && isSelectorNamed(deferred.Call.Fun, "Close") &&
				!iterationScoped[lastName(deferred.Call.Fun.(*ast.SelectorExpr).X)] && takesTesting(s, function) {
				s.report(deferred.Pos(), "test-checks", "release test resources with t.Cleanup")
			}
		}
	}
	ast.Inspect(s.file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.BinaryExpr:
			if (node.Op == token.EQL || node.Op == token.NEQ) &&
				(isIdent(node.X, "err") && isSentinel(node.Y) || isIdent(node.Y, "err") && isSentinel(node.X)) {
				s.report(node.Pos(), "test-checks", "compare errors with errors.Is or errors.As")
			}
		case *ast.CallExpr:
			testCall(s, node, base)
			if target := decodeTarget(node); e2e && target != nil && s.isOpenAPIType(targetType(target)) {
				s.report(node.Pos(), "e2e-openapi", decodeMessage)
			}
		case *ast.IndexExpr:
			if e2e && isDecoder(node.X) && s.isOpenAPIType(node.Index) {
				s.report(node.Pos(), "e2e-openapi", decodeMessage)
			}
		}
		return true
	})
}

func testCall(s *source, call *ast.CallExpr, base string) {
	switch {
	case s.is(call.Fun, "reflect", "DeepEqual"):
		for _, arg := range call.Args {
			if isIdent(arg, "err") {
				s.report(call.Pos(), "test-checks", "compare errors with errors.Is or errors.As")
			}
		}
	case s.is(call.Fun, "flag") && !s.is(call.Fun, "flag", "Parse") && !updateFlag(call):
		s.report(
			call.Pos(),
			"test-selector",
			"select shards with Bazel shard_count; tests take only -update* golden flags",
		)
	case s.is(call.Fun, "os", "Getenv", "LookupEnv") &&
		len(call.Args) == 1 &&
		base != "sharding_test.go" &&
		base != "valkey_test.go":
		if text, _ := stringLiteral(call.Args[0]); text == "TEST_SHARD_INDEX" || text == "TEST_TOTAL_SHARDS" {
			s.report(
				call.Pos(),
				"test-selector",
				"select shards with Bazel shard_count; do not add an application test selector",
			)
		}
	case s.is(call.Fun, "pgregory.net/rapid", "Check") || isSelectorNamed(call.Fun, "Repeat"):
		for _, arg := range call.Args {
			ast.Inspect(arg, func(node ast.Node) bool {
				if inner, ok := node.(*ast.CallExpr); ok &&
					(s.is(inner.Fun, apiModule+"internal/testpostgres", "New") || isSelectorNamed(inner.Fun, "Reset")) {
					s.report(
						inner.Pos(),
						"property-database",
						"create the database once per property and delete rows at the start of each case",
					)
				}
				return true
			})
		}
	case s.in("e2e/") && (isIdent(call.Fun, "runJourney") || isIdent(call.Fun, "runScenarioJourney")) &&
		!strings.HasSuffix(base, "_journeys_test.go") &&
		base != "journey_test.go" &&
		base != "fixture_scenario_test.go":
		s.report(call.Pos(), "journey-file", "put a journey's step table in the <domain>_journeys_test.go file")
	}
}

// scenarioParallel flags t.Parallel after newScenario and parallel scenario steps without meetScenario.
func scenarioParallel(s *source, function *ast.FuncDecl) {
	scenario, meets := false, false
	ast.Inspect(function.Body, func(node ast.Node) bool {
		if call, ok := node.(*ast.CallExpr); ok {
			scenario = scenario || isIdent(call.Fun, "newScenario")
			meets = meets || isIdent(call.Fun, "meetScenario")
		}
		return true
	})
	if !scenario {
		return
	}
	var visit func(body *ast.BlockStmt, inherited bool)
	visit = func(body *ast.BlockStmt, inherited bool) {
		created := false
		for _, statement := range body.List {
			ast.Inspect(statement, func(node ast.Node) bool {
				call, ok := node.(*ast.CallExpr)
				if !ok {
					return true
				}
				if isIdent(call.Fun, "newScenario") {
					created = true
				}
				if isSelectorNamed(call.Fun, "Parallel") && len(call.Args) == 0 && (created || inherited && !meets) {
					s.report(call.Pos(), "scenario-parallel",
						"call newScenario after t.Parallel and keep scenario steps sequential unless they meetScenario")
				}
				if isSelectorNamed(call.Fun, "Run") {
					for _, arg := range call.Args {
						if literal, ok := arg.(*ast.FuncLit); ok {
							visit(literal.Body, created || inherited)
						}
					}
					return false
				}
				return true
			})
		}
	}
	visit(function.Body, false)
}

func isSentinel(expr ast.Expr) bool {
	name := lastName(expr)
	return strings.HasPrefix(name, "Err") || strings.HasPrefix(name, "err") && name != "err" || name == "EOF"
}

const decodeMessage = "compare the raw response; do not decode it into generated OpenAPI types"

func (s *source) isOpenAPIType(expr ast.Expr) bool {
	switch typed := expr.(type) {
	case *ast.StarExpr:
		return s.isOpenAPIType(typed.X)
	case *ast.ArrayType:
		return s.isOpenAPIType(typed.Elt)
	case *ast.MapType:
		return s.isOpenAPIType(typed.Value)
	case nil:
		return false
	}
	importPath, name := s.ref(expr)
	return strings.HasPrefix(importPath, apiModule+"generated/openapi") && name != "StrictServerInterface"
}

func isDecoder(expr ast.Expr) bool {
	name := strings.ToLower(lastName(expr))
	return strings.Contains(name, "decode") || strings.Contains(name, "unmarshal")
}

// decodeTarget returns the destination of json.Unmarshal(data, dst), a Decode(dst) method or a decode helper.
func decodeTarget(call *ast.CallExpr) ast.Expr {
	if !isDecoder(call.Fun) || len(call.Args) == 0 {
		return nil
	}
	return call.Args[len(call.Args)-1]
}

// targetType returns the declared type of a decode destination, or nil when the file does not show it.
func targetType(target ast.Expr) ast.Expr {
	if unary, ok := target.(*ast.UnaryExpr); ok && unary.Op == token.AND {
		target = unary.X
	}
	switch target := target.(type) {
	case *ast.CompositeLit:
		return target.Type
	case *ast.CallExpr:
		if isIdent(target.Fun, "new") && len(target.Args) == 1 {
			return target.Args[0]
		}
	case *ast.Ident:
		if target.Obj == nil {
			return nil
		}
		switch decl := target.Obj.Decl.(type) {
		case *ast.ValueSpec:
			if decl.Type != nil {
				return decl.Type
			}
			for i, name := range decl.Names {
				if name.Name == target.Name && i < len(decl.Values) {
					return targetType(decl.Values[i])
				}
			}
		case *ast.AssignStmt:
			for i, lhs := range decl.Lhs {
				if isIdent(lhs, target.Name) && i < len(decl.Rhs) {
					return targetType(decl.Rhs[i])
				}
			}
		}
	}
	return nil
}

func updateFlag(call *ast.CallExpr) bool {
	if len(call.Args) == 0 || !isSelectorNamed(call.Fun, "Bool") {
		return false
	}
	name, _ := stringLiteral(call.Args[0])
	return strings.HasPrefix(name, "update")
}

func takesTesting(s *source, function *ast.FuncDecl) bool {
	for _, param := range function.Type.Params.List {
		if s.is(param.Type, "testing", "TB") || s.is(starOf(param.Type), "testing", "T", "B") {
			return true
		}
	}
	return false
}
