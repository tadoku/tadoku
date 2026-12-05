package main

import (
	"go/ast"
	"go/token"
	"regexp"
	"strconv"
)

var schemaChange = regexp.MustCompile(
	`(?i)\b(create|alter|drop)\s+(or\s+replace\s+)?(table|trigger|function|sequence)\b|\bsetval\s*\(`,
)

// serialMutations requires serialtest.Require in every test function that changes process-wide state, so the runtime
// guard fails the test if it or a parent runs in parallel. timex.TheWorld takes the test itself and needs no rule.
func serialMutations(s *source, function *ast.FuncDecl) {
	if takesTestingM(s, function) || receiverNamed(function, "scenario") {
		return
	}
	e2e := s.in("e2e/")
	guarded := false
	var mutations []ast.Node
	ast.Inspect(function.Body, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.AssignStmt:
			for _, target := range node.Lhs {
				if s.is(target, "github.com/golang-jwt/jwt/v4", "TimeFunc") {
					mutations = append(mutations, node)
				}
			}
		case *ast.CallExpr:
			switch {
			case s.is(node.Fun, apiModule+"internal/serialtest", "Require"):
				guarded = true
			case s.is(node.Fun, "github.com/google/uuid", "SetRand"):
				mutations = append(mutations, node)
			case e2e && sharedFixtureCall(s, node):
				mutations = append(mutations, node)
			}
		}
		return true
	})
	if guarded {
		return
	}
	for _, mutation := range mutations {
		s.report(
			mutation.Pos(),
			"serial-mutation",
			"call serialtest.Require(t, ...) in this function: it changes process-wide state, "+
				"so the test and its parents must not call t.Parallel",
		)
	}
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
