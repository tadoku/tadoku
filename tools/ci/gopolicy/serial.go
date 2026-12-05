package main

import (
	"go/ast"
	"go/token"
	"regexp"
	"slices"
	"strconv"
)

var schemaChange = regexp.MustCompile(
	`(?i)\b(create|alter|drop)\s+(or\s+replace\s+)?(table|trigger|function|sequence)\b|\bsetval\s*\(`,
)

// serialMutations requires serialtest.Require before every process-wide change in a test function, in the change's own
// function literal or one enclosing it, so the runtime guard fails the test if it or a parent runs in parallel. In
// e2e, timex.TheWorld runs only through the theWorld wrapper, which also checks scenarios and in-flight requests.
func serialMutations(s *source, function *ast.FuncDecl) {
	if takesTestingM(s, function) || receiverNamed(function, "scenario") {
		return
	}
	e2e := s.in("e2e/")
	scopes := []ast.Node{function}
	var guards, mutations []ast.Node
	ast.Inspect(function.Body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncLit:
			scopes = append(scopes, node)
		case *ast.AssignStmt:
			for _, target := range node.Lhs {
				if s.is(target, "github.com/golang-jwt/jwt/v4", "TimeFunc") {
					mutations = append(mutations, node)
				}
			}
		case *ast.CallExpr:
			switch {
			case s.is(node.Fun, apiModule+"internal/serialtest", "Require"):
				guards = append(guards, node)
			case s.is(node.Fun, "github.com/google/uuid", "SetRand"):
				mutations = append(mutations, node)
			case e2e && sharedFixtureCall(s, node):
				mutations = append(mutations, node)
			case e2e && function.Name.Name != "theWorld" && s.is(node.Fun, apiModule+"internal/timex", "TheWorld"):
				s.report(node.Pos(), "e2e-the-world", "call theWorld or atFixtureInstant, never timex.TheWorld, in e2e")
			}
		}
		return true
	})
	for _, mutation := range mutations {
		if !slices.ContainsFunc(guards, func(guard ast.Node) bool {
			scope := innermostScope(scopes, guard.Pos())
			return guard.Pos() < mutation.Pos() && scope.Pos() <= mutation.Pos() && mutation.End() <= scope.End()
		}) {
			s.report(
				mutation.Pos(),
				"serial-mutation",
				"call serialtest.Require(t, ...) before this change, in its function or one enclosing it: it changes "+
					"process-wide state, so the test and its parents must not call t.Parallel",
			)
		}
	}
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
