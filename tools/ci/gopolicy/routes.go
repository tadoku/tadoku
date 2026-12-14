package main

import (
	"go/ast"
	"go/token"
	"maps"
	"slices"
	"strconv"
	"strings"
)

var probeRoutes = map[string]bool{"GET /livez": true, "GET /readyz": true}

// metricsPortRoute reports whether a composition root may serve pattern on its private metrics port: Prometheus from
// the root and net/http/pprof under /debug/pprof/.
func metricsPortRoute(s *source, pattern string) bool {
	return s.in("cmd/") && (pattern == "/" || strings.HasPrefix(pattern, "/debug/pprof/"))
}

// productionRoutes rejects a route that production code registers by hand: business routes come only from the
// generated OpenAPI handlers, so a test or temporary endpoint can only live on a test router in a test file. A pattern
// is a string literal or constant the rule can read, or a string parameter that transport/http/router.go forwards. A
// pattern the rule cannot read counts only in transport/ or a file importing net/http, so a log handler's
// Handle(ctx, record) passes.
func productionRoutes(s *source) {
	httpCode := slices.Contains(slices.Collect(maps.Values(s.imports)), "net/http")
	ast.Inspect(s.file, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok || len(call.Args) == 0 ||
			!isSelectorNamed(call.Fun, "Handle") && !isSelectorNamed(call.Fun, "HandleFunc") {
			return true
		}
		pattern, kind := routePattern(call.Args[0])
		if kind == notPattern ||
			kind == unreadable && !httpCode && !s.in("transport/") ||
			kind == forwarded && s.in(routeRegistrar) ||
			kind == constant && (probeRoutes[pattern] || metricsPortRoute(s, pattern)) {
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

type patternKind int

const (
	unreadable patternKind = iota
	constant
	forwarded
	notPattern
)

const routeRegistrar = "transport/http/router.go"

// routePattern returns the value of a constant route pattern, forwarded for a string parameter of the enclosing
// function, notPattern for a parameter of another type, and unreadable otherwise.
func routePattern(expr ast.Expr) (string, patternKind) {
	switch expr := expr.(type) {
	case *ast.BasicLit:
		value, err := strconv.Unquote(expr.Value)
		if expr.Kind == token.STRING && err == nil {
			return value, constant
		}
	case *ast.BinaryExpr:
		left, leftKind := routePattern(expr.X)
		right, rightKind := routePattern(expr.Y)
		if expr.Op == token.ADD && leftKind == constant && rightKind == constant {
			return left + right, constant
		}
	case *ast.ParenExpr:
		return routePattern(expr.X)
	case *ast.Ident:
		if expr.Obj == nil {
			return "", unreadable
		}
		if parameter, ok := expr.Obj.Decl.(*ast.Field); ok {
			if typeName, ok := parameter.Type.(*ast.Ident); ok && typeName.Name == "string" {
				return "", forwarded
			}
			return "", notPattern
		}
		spec, ok := expr.Obj.Decl.(*ast.ValueSpec)
		if expr.Obj.Kind != ast.Con || !ok {
			return "", unreadable
		}
		for i, name := range spec.Names {
			if name.Name == expr.Name && i < len(spec.Values) {
				return routePattern(spec.Values[i])
			}
		}
	}
	return "", unreadable
}
