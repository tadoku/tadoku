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
	ownerPoolUsers   = setOf("checkProductionBaseline", "resetRelationships")
	goldenRunners    = setOf("runBaselineCase", "runCase", "runCaseAt", "runScenarioCase", "runScenarioCaseAt")
	seedStatement    = regexp.MustCompile(`(?is)^\s*(insert\s+into|update\s+\w+\s+set|delete\s+from)\b`)
)

// harnessRules keeps E2E tests on the harness paths that hold the suite's guarantees: the owner pool only for fixture
// SQL (ownerPoolMethods) or a fixture helper (ownerPoolUsers, pgx's Begin helpers and scenario tenant registration),
// the suite database only through its fields, synctest bubbles that build their own pools and router, one PostgreSQL
// reset that restores the relationship baseline, jwt.TimeFunc only through withJWTTime, and golden cases seeded only
// from their files.
func harnessRules(s *source, function *ast.FuncDecl, reported map[token.Pos]bool) {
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
			if node.Sel.Name == "db" && !suiteDatabaseUse(node, parent) {
				s.report(node.Pos(), "e2e-db", dbMessage)
			}
			if node.Sel.Name == "Pool" && lastName(node.X) == "db" && !reported[node.Pos()] &&
				!ownerPoolUse(s, node, parent, function.Name.Name) {
				s.report(node.Pos(), "e2e-owner-pool",
					"the owner pool runs fixture reset and verification SQL only; give application code api.db.AppPool")
			}
			if node.Sel.Name == "DSN" && lastName(node.X) == "db" ||
				node.Sel.Name == "pool" && !fixtureSQLMethod(function) {
				s.report(node.Pos(), "e2e-owner-pool",
					"reach the owner role only through fixture SQL methods; never its DSN or fixtureSQL's pool")
			}
			if node.Sel.Name == "Reset" && lastName(node.X) == "db" && function.Name.Name != "resetDatabase" {
				s.report(node.Pos(), "e2e-reset",
					"reset PostgreSQL with resetDatabase, which also restores the relationship baseline")
			}
		case *ast.CallExpr:
			if s.is(node.Fun, apiModule+"internal/testpostgres", "New") && function.Name.Name != "newTestAPI" {
				s.report(node.Pos(), "e2e-db", dbMessage)
			}
		case *ast.Ident:
			if node.Name == "openBubblePool" && function.Name.Name != "bubbleAppPool" &&
				function.Name.Name != "bubbleOwnerPool" {
				s.report(node.Pos(), "e2e-bubble", "open bubble pools with bubbleAppPool or bubbleOwnerPool")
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

// bubbles checks every testing/synctest bubble in an API test function with bubbleRules, with the e2e harness parts
// only in e2e, and returns the positions it reported.
func bubbles(s *source, function *ast.FuncDecl, e2e bool) map[token.Pos]bool {
	reported := map[token.Pos]bool{}
	ast.Inspect(function.Body, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok || !s.is(call.Fun, "testing/synctest", "Test") || len(call.Args) != 2 {
			return true
		}
		if bubble, ok := call.Args[1].(*ast.FuncLit); ok {
			bubbleRules(s, bubble, reported, e2e)
		} else {
			s.report(call.Args[1].Pos(), "e2e-bubble",
				"pass synctest.Test a function literal, so the bubble is checked")
		}
		return true
	})
	return reported
}

const dbMessage = "use the suite's database only through its fields and methods; reset it with resetDatabase"

// suiteDatabaseUse reports whether a suite's db field is used in place: a member access, a nil check or the db field
// of another suite literal.
func suiteDatabaseUse(db *ast.SelectorExpr, parent ast.Node) bool {
	switch parent := parent.(type) {
	case *ast.SelectorExpr:
		return parent.X == db
	case *ast.BinaryExpr:
		return isIdent(parent.X, "nil") || isIdent(parent.Y, "nil")
	case *ast.KeyValueExpr:
		return parent.Value == db && isIdent(parent.Key, "db")
	}
	return false
}

// ownerPoolUse reports whether parent uses the owner pool selector for fixture SQL or hands it to a fixture helper.
// Only bubbleOwnerPool, in function, may copy its configuration, since a pool opened from it runs as the owner.
func ownerPoolUse(s *source, pool *ast.SelectorExpr, parent ast.Node, function string) bool {
	switch parent := parent.(type) {
	case *ast.SelectorExpr:
		return ownerPoolMethods[parent.Sel.Name] && (parent.Sel.Name != "Config" || function == "bubbleOwnerPool")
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

// bubbleRules flags, in a synctest.Test callback, the suite's shared pools, routers and listeners and any pool
// captured from outside the bubble: a bubble opens and closes its own pools with bubbleAppPool and bubbleOwnerPool,
// serves requests only through a handler newBubbleRouter builds in it, and keeps listeners outside.
func bubbleRules(s *source, bubble *ast.FuncLit, reported map[token.Pos]bool, e2e bool) {
	report := func(node ast.Node, message string) {
		reported[node.Pos()] = true
		s.report(node.Pos(), "e2e-bubble", message)
	}
	inside := func(pos token.Pos) bool { return bubble.Pos() <= pos && pos < bubble.End() }
	var serves []ast.Expr
	var stack []ast.Node
	ast.Inspect(bubble.Body, func(node ast.Node) bool {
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
			switch {
			case (node.Sel.Name == "Pool" || node.Sel.Name == "AppPool") && testDatabase(node.X):
				if !isSelectorNamed(asExpr(parent), "Config") {
					report(node, "a bubble opens and closes its own pools with bubbleAppPool and bubbleOwnerPool")
				}
			case e2e && node.Sel.Name == "handler" && isIdent(node.X, "api"):
				report(node, "serve bubble requests through newBubbleRouter, never a shared router")
			}
		case *ast.Ident:
			switch {
			case e2e && node.Name == "scoringEnabledHandler":
				report(node, "serve bubble requests through newBubbleRouter, never a shared router")
			case e2e && node.Name == "leaderboardValkey":
				report(node, "a bubble opens its own Valkey client, as newBubbleRouter does; never use the suite's")
			case node.Obj != nil && !inside(node.Obj.Pos()) && capturedPool(s, node):
				report(node, "a bubble opens and closes its own pools; never use one opened outside it")
			}
		case *ast.CallExpr:
			if s.is(node.Fun, "net", "Listen", "ListenTCP") || isIdent(node.Fun, "emailSMTPServer") ||
				isIdent(node.Fun, "startSMTPFixture") {
				report(node, "start listeners such as the SMTP fixture outside the bubble")
			}
			if !e2e {
				return true
			}
			switch {
			case s.is(node.Fun, "github.com/jackc/pgx/v5/pgxpool", "New", "NewWithConfig"):
				report(node, "open bubble pools with bubbleAppPool or bubbleOwnerPool, which close them in the bubble")
			case isIdentPrefixed(node.Fun, "newTestRouter"):
				report(node, "build a bubble's router with newBubbleRouter")
			case isSelectorNamed(node.Fun, "serve"):
				report(node, "serve bubble requests through newBubbleRouter with s.serveWith, never a shared router")
			case isSelectorNamed(node.Fun, "serveWith") && len(node.Args) > 1:
				serves = append(serves, node.Args[1])
			case isSelectorNamed(node.Fun, "ServeHTTP"):
				serves = append(serves, node.Fun.(*ast.SelectorExpr).X)
			}
		}
		return true
	})
	for _, handler := range serves {
		if !reported[handler.Pos()] && !builtInBubble(handler, inside) {
			report(handler, "serve only a handler newBubbleRouter builds in the bubble")
		}
	}
}

// capturedPool reports whether ident names a pool or client: a *pgxpool.Pool, fixtureSQL or valkey-go Client
// parameter, or a variable assigned a fixture pool, an opened pool or the suite's Valkey client.
func capturedPool(s *source, ident *ast.Ident) bool {
	switch decl := ident.Obj.Decl.(type) {
	case *ast.Field:
		return s.is(starOf(decl.Type), "github.com/jackc/pgx/v5/pgxpool", "Pool") || isIdent(decl.Type, "fixtureSQL") ||
			s.is(decl.Type, "github.com/valkey-io/valkey-go", "Client")
	case *ast.AssignStmt:
		for i, lhs := range decl.Lhs {
			if isIdent(lhs, ident.Name) {
				return poolSource(s, decl.Rhs[min(i, len(decl.Rhs)-1)])
			}
		}
	case *ast.ValueSpec:
		if s.is(starOf(decl.Type), "github.com/jackc/pgx/v5/pgxpool", "Pool") ||
			s.is(decl.Type, "github.com/valkey-io/valkey-go", "Client") {
			return true
		}
		for i, name := range decl.Names {
			if name.Name == ident.Name && i < len(decl.Values) {
				return poolSource(s, decl.Values[i])
			}
		}
		return false
	}
	return false
}

// fixtureSQLMethod reports whether function is one of fixtureSQL's SQL methods, the only code that reads its pool.
func fixtureSQLMethod(function *ast.FuncDecl) bool {
	name := function.Name.Name
	return receiverNamed(function, "fixtureSQL") && (name == "Exec" || name == "Query" || name == "QueryRow")
}

// testDatabase reports whether expr names a test database: the suite's db, or a test's database fixture.
func testDatabase(expr ast.Expr) bool {
	name := lastName(expr)
	return name == "db" || name == "database"
}

func poolSource(s *source, expr ast.Expr) bool {
	if selector, ok := expr.(*ast.SelectorExpr); ok {
		return (selector.Sel.Name == "Pool" || selector.Sel.Name == "AppPool") && testDatabase(selector.X) ||
			isIdent(selector.X, "leaderboardValkey")
	}
	call, ok := expr.(*ast.CallExpr)
	return ok && (s.is(call.Fun, "github.com/jackc/pgx/v5/pgxpool", "New", "NewWithConfig") ||
		s.is(call.Fun, "github.com/valkey-io/valkey-go", "NewClient") ||
		s.is(call.Fun, apiModule+"infra/valkey", "Open") ||
		isIdent(call.Fun, "bubbleAppPool") || isIdent(call.Fun, "bubbleOwnerPool") ||
		isIdent(call.Fun, "openBubblePool"))
}

// builtInBubble reports whether handler is a newBubbleRouter call, or a variable assigned one, inside the bubble.
func builtInBubble(handler ast.Expr, inside func(token.Pos) bool) bool {
	if call, ok := handler.(*ast.CallExpr); ok {
		return isIdent(call.Fun, "newBubbleRouter")
	}
	ident, ok := handler.(*ast.Ident)
	if !ok || ident.Obj == nil || !inside(ident.Obj.Pos()) {
		return false
	}
	assign, ok := ident.Obj.Decl.(*ast.AssignStmt)
	if !ok {
		return false
	}
	for i, lhs := range assign.Lhs {
		if isIdent(lhs, ident.Name) {
			call, ok := assign.Rhs[min(i, len(assign.Rhs)-1)].(*ast.CallExpr)
			return ok && isIdent(call.Fun, "newBubbleRouter")
		}
	}
	return false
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
