package main

import (
	"go/ast"
	"go/token"
	"strconv"
)

var probeRoutes = map[string]bool{"GET /livez": true, "GET /readyz": true}

// productionRoutes rejects a route that production code registers by hand: business routes come only from the
// generated OpenAPI handlers, so a test or temporary endpoint can only live on a test router in a test file.
func productionRoutes(s *source) {
	ast.Inspect(s.file, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok || len(call.Args) == 0 ||
			!isSelectorNamed(call.Fun, "Handle") && !isSelectorNamed(call.Fun, "HandleFunc") {
			return true
		}
		literal, ok := call.Args[0].(*ast.BasicLit)
		if !ok || literal.Kind != token.STRING {
			return true
		}
		if pattern, err := strconv.Unquote(literal.Value); err == nil && !probeRoutes[pattern] {
			s.report(
				call.Pos(),
				"production-route",
				"add the operation to spec/openapi.yaml; production routes come from the generated handlers, "+
					"test endpoints from test routers",
			)
		}
		return true
	})
}
