package main

import (
	"go/ast"
	"go/token"
	"strconv"
)

var probeRoutes = map[string]bool{"GET /livez": true, "GET /readyz": true}

// productionRoutes rejects a route that production code registers by hand: business routes come only from the
// generated OpenAPI handlers, so a test or temporary endpoint can only live on a test router in a test file. A pattern
// is a string literal or constant the rule can read, or a parameter a registrar forwards.
func productionRoutes(s *source) {
	ast.Inspect(s.file, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok || len(call.Args) == 0 ||
			!isSelectorNamed(call.Fun, "Handle") && !isSelectorNamed(call.Fun, "HandleFunc") {
			return true
		}
		if pattern, forwarded, ok := routePattern(call.Args[0]); forwarded || ok && probeRoutes[pattern] {
			return true
		}
		s.report(
			call.Pos(),
			"production-route",
			"add the operation to spec/openapi.yaml; production routes come from the generated handlers, "+
				"test endpoints from test routers",
		)
		return true
	})
}

// routePattern returns the constant value of a route pattern expression, or forwarded when it is a parameter of the
// enclosing function.
func routePattern(expr ast.Expr) (pattern string, forwarded, ok bool) {
	switch expr := expr.(type) {
	case *ast.BasicLit:
		value, err := strconv.Unquote(expr.Value)
		return value, false, expr.Kind == token.STRING && err == nil
	case *ast.BinaryExpr:
		left, _, leftOK := routePattern(expr.X)
		right, _, rightOK := routePattern(expr.Y)
		return left + right, false, expr.Op == token.ADD && leftOK && rightOK
	case *ast.ParenExpr:
		return routePattern(expr.X)
	case *ast.Ident:
		if expr.Obj == nil {
			return "", false, false
		}
		if _, parameter := expr.Obj.Decl.(*ast.Field); parameter {
			return "", true, false
		}
		spec, constant := expr.Obj.Decl.(*ast.ValueSpec)
		if expr.Obj.Kind != ast.Con || !constant {
			return "", false, false
		}
		for i, name := range spec.Names {
			if name.Name == expr.Name && i < len(spec.Values) {
				return routePattern(spec.Values[i])
			}
		}
	}
	return "", false, false
}
