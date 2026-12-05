package main

import (
	"go/ast"
	"go/token"
	"regexp"
	"slices"
	"strings"
)

var (
	ownerPoolMethods = setOf("Begin", "BeginTx", "Config", "CopyFrom", "Exec", "Query", "QueryRow", "SendBatch")
	ownerPoolUsers   = setOf("bubblePool", "checkProductionBaseline", "resetRelationships")
	goldenRunners    = setOf("runCase", "runCaseAt", "runScenarioCase", "runScenarioCaseAt")
	seedStatement    = regexp.MustCompile(`(?is)^\s*(insert\s+into|update\s+\w+\s+set|delete\s+from)\b`)
)

// harnessRules keeps E2E tests on the harness paths that hold the suite's guarantees: the owner pool only for
// fixture SQL (ownerPoolMethods) or a fixture helper (ownerPoolUsers, pgx's Begin helpers and scenario tenant
// registration), synctest bubbles that build their own pools and router, one PostgreSQL reset that restores the
// relationship baseline, jwt.TimeFunc only through withJWTTime, and golden cases seeded only from their files.
func harnessRules(s *source, function *ast.FuncDecl) {
	reported := map[token.Pos]bool{}
	ast.Inspect(function.Body, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok || !s.is(call.Fun, "testing/synctest", "Test") || len(call.Args) != 2 {
			return true
		}
		if bubble, ok := call.Args[1].(*ast.FuncLit); ok {
			bubbleRules(s, bubble.Body, reported)
		}
		return true
	})
	var stack []ast.Node
	ast.Inspect(function.Body, func(node ast.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		parent := ast.Node(nil)
		if len(stack) > 0 {
			parent = stack[len(stack)-1]
		}
		stack = append(stack, node)
		switch node := node.(type) {
		case *ast.SelectorExpr:
			if node.Sel.Name == "Pool" && lastName(node.X) == "db" && !reported[node.Pos()] &&
				!ownerPoolUse(s, node, parent) {
				s.report(node.Pos(), "e2e-owner-pool",
					"the owner pool runs fixture reset and verification SQL only; give application code api.db.AppPool")
			}
		case *ast.CallExpr:
			if isSelectorNamed(node.Fun, "Reset") && lastName(node.Fun.(*ast.SelectorExpr).X) == "db" &&
				function.Name.Name != "resetDatabase" {
				s.report(node.Pos(), "e2e-reset",
					"reset PostgreSQL with resetDatabase, which also restores the relationship baseline")
			}
		case *ast.AssignStmt:
			for _, target := range node.Lhs {
				if s.is(target, "github.com/golang-jwt/jwt/v4", "TimeFunc") && !takesTestingM(s, function) &&
					function.Name.Name != "withJWTTime" {
					s.report(target.Pos(), "e2e-jwt-time",
						"sign tokens at another time with withJWTTime, which restores the fixture instant")
				}
			}
		}
		return true
	})
	if runsGoldenCases(function) {
		ast.Inspect(function.Body, func(node ast.Node) bool {
			if text, ok := stringLiteral(asExpr(node)); ok && seedStatement.MatchString(text) {
				s.report(node.Pos(), "e2e-case-seed",
					"load a golden case's starting data from its setup.sql and relationships.json, not from Go")
			}
			return true
		})
	}
}

// ownerPoolUse reports whether parent uses the owner pool selector for fixture SQL or hands it to a fixture helper.
func ownerPoolUse(s *source, pool *ast.SelectorExpr, parent ast.Node) bool {
	switch parent := parent.(type) {
	case *ast.SelectorExpr:
		return ownerPoolMethods[parent.Sel.Name]
	case *ast.CallExpr:
		if !slices.Contains(parent.Args, ast.Expr(pool)) {
			return false
		}
		ident, ok := parent.Fun.(*ast.Ident)
		return ok && ownerPoolUsers[ident.Name] ||
			s.is(parent.Fun, "github.com/jackc/pgx/v5", "BeginFunc", "BeginTxFunc") ||
			s.is(parent.Fun, apiModule+"app/tenantlifecycle", "NewApplication")
	}
	return false
}

// bubbleRules flags, in a synctest.Test callback, the suite's shared pools, routers and listeners: a bubble opens and
// closes its own pools with bubblePool, serves requests through newBubbleRouter, and keeps listeners outside.
func bubbleRules(s *source, body *ast.BlockStmt, reported map[token.Pos]bool) {
	report := func(node ast.Node, message string) {
		reported[node.Pos()] = true
		s.report(node.Pos(), "e2e-bubble", message)
	}
	builds := false
	var serves []ast.Node
	var stack []ast.Node
	ast.Inspect(body, func(node ast.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		parent := ast.Node(nil)
		if len(stack) > 0 {
			parent = stack[len(stack)-1]
		}
		stack = append(stack, node)
		if call, ok := node.(*ast.CallExpr); ok {
			builds = builds || isIdent(call.Fun, "newBubbleRouter")
			if isSelectorNamed(call.Fun, "serveWith") || isSelectorNamed(call.Fun, "ServeHTTP") {
				serves = append(serves, call)
			}
		}
		switch node := node.(type) {
		case *ast.SelectorExpr:
			switch {
			case (node.Sel.Name == "Pool" || node.Sel.Name == "AppPool") && lastName(node.X) == "db":
				if isSelectorNamed(asExpr(parent), "Config") || passedTo(parent, node, "bubblePool") {
					return true
				}
				report(node, "a bubble opens and closes its own pools; copy the fixture pool with bubblePool")
			case node.Sel.Name == "handler" && isIdent(node.X, "api"):
				report(node, "serve bubble requests through newBubbleRouter, never a shared router")
			}
		case *ast.Ident:
			if node.Name == "scoringEnabledHandler" {
				report(node, "serve bubble requests through newBubbleRouter, never a shared router")
			}
		case *ast.CallExpr:
			switch {
			case s.is(node.Fun, "github.com/jackc/pgx/v5/pgxpool", "New", "NewWithConfig"):
				report(node, "open bubble pools with bubblePool, which copies the fixture configuration and closes it")
			case isIdentPrefixed(node.Fun, "newTestRouter"):
				report(node, "build a bubble's router with newBubbleRouter")
			case isSelectorNamed(node.Fun, "serve"):
				report(node, "serve bubble requests through newBubbleRouter with s.serveWith, never a shared router")
			case s.is(node.Fun, "net", "Listen", "ListenTCP") || isIdent(node.Fun, "emailSMTPServer"):
				report(node, "start listeners such as the SMTP fixture outside the bubble")
			}
		}
		return true
	})
	for _, serve := range serves {
		if !builds && !reported[serve.Pos()] {
			report(serve, "build the router a bubble serves with newBubbleRouter in the bubble")
		}
	}
}

func isIdentPrefixed(expr ast.Expr, prefix string) bool {
	ident, ok := expr.(*ast.Ident)
	return ok && strings.HasPrefix(ident.Name, prefix)
}

func passedTo(parent ast.Node, arg ast.Expr, function string) bool {
	call, ok := parent.(*ast.CallExpr)
	return ok && isIdent(call.Fun, function) && slices.Contains(call.Args, arg)
}

func asExpr(node ast.Node) ast.Expr {
	expr, _ := node.(ast.Expr)
	return expr
}

func runsGoldenCases(function *ast.FuncDecl) bool {
	runs := false
	ast.Inspect(function.Body, func(node ast.Node) bool {
		if call, ok := node.(*ast.CallExpr); ok {
			if ident, ok := call.Fun.(*ast.Ident); ok && goldenRunners[ident.Name] {
				runs = true
			}
		}
		return !runs
	})
	return runs
}
