package main

import (
	"go/ast"
	"go/token"
	"regexp"
	"slices"
	"strconv"
)

var schemaChange = regexp.MustCompile(
	`(?i)\b(create|alter|drop)\s+(or\s+replace\s+|unique\s+|temp(orary)?\s+|materialized\s+)?` +
		`(table|trigger|function|sequence|policy|index|role|type|view|schema|extension)\b` +
		`|(^|;)\s*(grant|revoke|truncate)\b|\bsetval\s*\(`,
)

// serialMutations requires serialtest.Require before every process-wide change, as an unconditional statement of the
// function that owns the change's test: the nearest enclosing function, or function literal taking a *testing.T or
// testing.TB, so the runtime guard binds the T that changes the state. A parent's guard does not stop a subtest from
// calling t.Parallel. In e2e, timex.TheWorld runs only through the theWorld wrapper, and a scenario method may start a
// worker, which the scenario scopes to its tenant.
func serialMutations(s *source, function *ast.FuncDecl) {
	if takesTestingM(s, function) {
		return
	}
	e2e := s.in("e2e/")
	scenario := receiverNamed(function, "scenario")
	owners := []ast.Node{function}
	guards := map[ast.Node][]token.Pos{function: directGuards(s, function.Type, function.Body)}
	var mutations []ast.Node
	ast.Inspect(function.Body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncLit:
			if len(testParams(s, node.Type)) > 0 {
				owners = append(owners, node)
				guards[node] = directGuards(s, node.Type, node.Body)
			}
		case *ast.AssignStmt:
			for _, target := range node.Lhs {
				if s.is(target, "github.com/golang-jwt/jwt/v4", "TimeFunc") {
					mutations = append(mutations, node)
				}
			}
		case *ast.CallExpr:
			switch {
			case s.is(node.Fun, "github.com/google/uuid", "SetRand"):
				mutations = append(mutations, node)
			case e2e && scenario && s.is(node.Fun, apiModule+"app/worker", "NewApplication"):
			case e2e && sharedFixtureCall(s, node):
				mutations = append(mutations, node)
			case e2e && function.Name.Name != "theWorld" && s.is(node.Fun, apiModule+"internal/timex", "TheWorld"):
				s.report(node.Pos(), "e2e-the-world", "call theWorld or atFixtureInstant, never timex.TheWorld, in e2e")
			}
		}
		return true
	})
	for _, mutation := range mutations {
		owner := innermostScope(owners, mutation.Pos())
		if !slices.ContainsFunc(guards[owner], func(guard token.Pos) bool { return guard < mutation.Pos() }) {
			s.report(
				mutation.Pos(),
				"serial-mutation",
				"call serialtest.Require(t, ...) unconditionally before this change, "+
					"in the function that owns its test: it changes process-wide state, "+
					"so that test and its parents must not call t.Parallel",
			)
		}
	}
}

// directGuards returns the serialtest.Require calls that are top-level statements of body and, when the function
// takes a test, pass that test.
func directGuards(s *source, function *ast.FuncType, body *ast.BlockStmt) []token.Pos {
	tests := testParams(s, function)
	var guards []token.Pos
	for _, statement := range body.List {
		if expression, ok := statement.(*ast.ExprStmt); ok {
			call, ok := expression.X.(*ast.CallExpr)
			if ok && s.is(call.Fun, apiModule+"internal/serialtest", "Require") && passesOneOf(call, tests) {
				guards = append(guards, call.Pos())
			}
		}
	}
	return guards
}

// testParams returns the names of a function type's *testing.T and testing.TB parameters, with _ for an unnamed one:
// a function taking an unnamed test still owns its mutations, but no guard can pass that test.
func testParams(s *source, function *ast.FuncType) []string {
	var names []string
	for _, param := range function.Params.List {
		if s.is(starOf(param.Type), "testing", "T") || s.is(param.Type, "testing", "TB") {
			if len(param.Names) == 0 {
				names = append(names, "_")
			}
			for _, name := range param.Names {
				names = append(names, name.Name)
			}
		}
	}
	return names
}

// passesOneOf reports whether a call's first argument is one of tests, or tests is empty.
func passesOneOf(call *ast.CallExpr, tests []string) bool {
	if len(tests) == 0 {
		return true
	}
	argument, ok := call.Args[0].(*ast.Ident)
	return ok && slices.Contains(tests, argument.Name)
}

// innermostScope returns the narrowest of scopes, a function and its function literals, that contains pos.
func innermostScope(scopes []ast.Node, pos token.Pos) ast.Node {
	innermost := scopes[0]
	for _, scope := range scopes[1:] {
		if scope.Pos() <= pos && pos < scope.End() && scope.Pos() >= innermost.Pos() {
			innermost = scope
		}
	}
	return innermost
}

// sharedFixtureCall reports E2E calls that reset or fault the shared database, Flipt fixture or schema, or start a
// worker outside a scenario.
func sharedFixtureCall(s *source, call *ast.CallExpr) bool {
	selector, ok := call.Fun.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	switch selector.Sel.Name {
	case "Reset":
		owner := lastName(selector.X)
		return owner == "db" || owner == "flipt"
	case "SetUnavailable":
		return true
	case "Exec":
		changes := false
		for _, arg := range call.Args {
			ast.Inspect(arg, func(node ast.Node) bool {
				if literal, ok := node.(*ast.BasicLit); ok && literal.Kind == token.STRING {
					text, err := strconv.Unquote(literal.Value)
					changes = changes || err == nil && schemaChange.MatchString(text)
				}
				return true
			})
		}
		return changes
	}
	return s.is(call.Fun, apiModule+"app/worker", "NewApplication")
}

// fliptClients keeps tests that open a real Flipt SDK client serial, because concurrent clients race in the SDK's
// WebAssembly runtime: only infra/flipt and cmd/tadoku-api tests may open one, and nothing there runs in parallel.
func fliptClients(s *source) {
	inFliptPackage := s.in("infra/flipt/", "cmd/tadoku-api/")
	ast.Inspect(s.file, func(node ast.Node) bool {
		selector, ok := node.(*ast.SelectorExpr)
		switch {
		case !ok:
		case inFliptPackage && selector.Sel.Name == "Parallel":
			s.report(selector.Pos(), "serial-mutation",
				"tests in infra/flipt and cmd/tadoku-api open real Flipt SDK clients, which race when concurrent; "+
					"never call t.Parallel here")
		case !inFliptPackage && (s.is(selector, "go.flipt.io/flipt-client", "NewClient") ||
			s.is(selector, apiModule+"infra/flipt", "New", "NewProvider")):
			s.report(selector.Pos(), "serial-mutation",
				"use internal/testflipt; only tests in infra/flipt and cmd/tadoku-api, which never run in parallel, "+
					"open a real Flipt SDK client")
		}
		return true
	})
}

func takesTestingM(s *source, function *ast.FuncDecl) bool {
	for _, param := range function.Type.Params.List {
		if s.is(starOf(param.Type), "testing", "M") {
			return true
		}
	}
	return false
}

func receiverNamed(function *ast.FuncDecl, name string) bool {
	return function.Recv != nil && len(function.Recv.List) == 1 && lastName(function.Recv.List[0].Type) == name
}
