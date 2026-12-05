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
	var mutations, parallels []ast.Node
	holdsFlipt := false
	named := map[*ast.Ident]bool{}
	ast.Inspect(function.Body, func(node ast.Node) bool {
		if reference, ok := node.(ast.Expr); ok && fliptReference(s, reference, named) {
			mutations = append(mutations, node)
			holdsFlipt = true
		}
		if call, ok := node.(*ast.CallExpr); ok && isSelectorNamed(call.Fun, "Parallel") && len(call.Args) == 0 {
			parallels = append(parallels, call)
		}
		switch node := node.(type) {
		case *ast.FuncLit:
			if len(testParams(s, node.Type)) > 0 {
				owners = append(owners, node)
				guards[node] = directGuards(s, node.Type, node.Body)
			}
		case *ast.AssignStmt:
			for i, target := range node.Lhs {
				enablesFlipt := isSelectorNamed(target, "FliptEnabled") && i < len(node.Rhs) &&
					!isIdent(node.Rhs[i], "false")
				if s.is(target, "github.com/golang-jwt/jwt/v4", "TimeFunc") || enablesFlipt {
					mutations = append(mutations, node)
				}
				holdsFlipt = holdsFlipt || enablesFlipt
			}
		case *ast.KeyValueExpr:
			if isIdent(node.Key, "FliptEnabled") && !isIdent(node.Value, "false") {
				mutations = append(mutations, node)
				holdsFlipt = true
			}
		case *ast.CompositeLit:
			if s.in("infra/flipt/") && isIdent(node.Type, "observedTransport") {
				mutations = append(mutations, node)
				holdsFlipt = true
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
	if holdsFlipt {
		for _, parallel := range parallels {
			s.report(parallel.Pos(), "serial-mutation",
				"a test that holds a Flipt constructor runs no subtest in parallel: its subtests could open real "+
					"SDK clients concurrently, and the parent's guard does not stop a child's t.Parallel")
		}
	}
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

// fliptAliases flags package-level test variables that hold a Flipt constructor: the function calling one in another
// file can't be matched to the guard it needs.
func fliptAliases(s *source) {
	for _, decl := range s.file.Decls {
		general, ok := decl.(*ast.GenDecl)
		if !ok || general.Tok != token.VAR {
			continue
		}
		for _, spec := range general.Specs {
			for _, value := range spec.(*ast.ValueSpec).Values {
				named, found := map[*ast.Ident]bool{}, false
				ast.Inspect(value, func(node ast.Node) bool {
					reference, ok := node.(ast.Expr)
					found = found || ok && fliptReference(s, reference, named)
					return !found
				})
				if found {
					s.report(value.Pos(), "serial-mutation",
						"call the Flipt constructor in the test that guards it with serialtest.Require, not through a "+
							"package-level variable")
				}
			}
		}
	}
}

// fliptReference reports whether expr refers to a Flipt constructor, called or not: a constructor kept in a table, map,
// closure or return value still opens a real client wherever it runs. named collects the selector names and literal
// keys it has seen, so neither counts again as a bare identifier.
func fliptReference(s *source, expr ast.Expr, named map[*ast.Ident]bool) bool {
	switch expr := expr.(type) {
	case *ast.SelectorExpr:
		named[expr.Sel] = true
		return fliptConstructor(s, expr)
	case *ast.KeyValueExpr:
		if key, ok := expr.Key.(*ast.Ident); ok {
			named[key] = true
		}
	case *ast.Ident:
		return !named[expr] && fliptConstructor(s, expr)
	}
	return false
}

// fliptConstructor reports a function that may create a real Flipt SDK client, called or passed on as a factory:
// concurrent clients race in the SDK's WebAssembly runtime, so a test that creates one, or enables Flipt in a
// configuration it starts, stays serial.
func fliptConstructor(s *source, function ast.Expr) bool {
	if s.is(function, "go.flipt.io/flipt-client", "NewClient") ||
		s.is(function, apiModule+"infra/flipt", "New", "NewProvider") {
		return true
	}
	if s.in("infra/flipt/") && (isIdent(function, "New") || isIdent(function, "NewProvider") ||
		isIdent(function, "loadSnapshot") || isIdent(function, "withObservability")) {
		return true
	}
	ident, ok := function.(*ast.Ident)
	if !ok || ident.Obj == nil || ident.Obj.Kind != ast.Var {
		return false
	}
	spec, ok := ident.Obj.Decl.(*ast.ValueSpec)
	if !ok {
		return false
	}
	for i, name := range spec.Names {
		if name.Name == ident.Name && i < len(spec.Values) && spec.Values[i] != function {
			return fliptConstructor(s, spec.Values[i])
		}
	}
	return false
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
