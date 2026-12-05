package main

import (
	"go/ast"
	"go/token"
	"path"
	"regexp"
	"strconv"
	"strings"
)

const (
	apiPath   = "services/tadoku-api/"
	apiImport = "github.com/tadoku/tadoku/services/tadoku-api/"
)

var (
	retryLibraries = []string{
		"github.com/avast/retry-go",
		"github.com/cenkalti/backoff",
		"github.com/eapache/go-resiliency",
		"github.com/hashicorp/go-retryablehttp",
		"github.com/jpillora/backoff",
		"github.com/sethvargo/go-retry",
	}
	mockLibraries = []string{
		"github.com/golang/mock",
		"github.com/stretchr/testify/mock",
		"github.com/vektra/mockery",
		"go.uber.org/mock",
	}
	versionElement = regexp.MustCompile(`^v[0-9]+$`)
)

// analyzeRepo checks where Tadoku API layers may open transactions, authorize the actor and reach repositories.
func analyzeRepo(rel string, file *ast.File) []finding {
	if !strings.HasPrefix(rel, apiPath) {
		return nil
	}
	if strings.HasSuffix(rel, "_test.go") {
		return testDoubles(file)
	}
	rel = strings.TrimPrefix(rel, apiPath)
	in := func(prefixes ...string) bool {
		for _, prefix := range prefixes {
			if strings.HasPrefix(rel, prefix) {
				return true
			}
		}
		return false
	}

	var findings []finding
	report := func(pos token.Pos, rule, message string) {
		findings = append(findings, finding{pos: pos, rule: rule, message: message})
	}
	imports := map[string]string{}
	for _, spec := range file.Imports {
		importPath, _ := strconv.Unquote(spec.Path.Value)
		name := path.Base(importPath)
		if versionElement.MatchString(name) {
			name = path.Base(path.Dir(importPath))
		}
		if spec.Name != nil {
			name = spec.Name.Name
		}
		imports[name] = importPath
		for _, library := range retryLibraries {
			if importPath == library || strings.HasPrefix(importPath, library+"/") {
				report(spec.Pos(), "transaction-retry",
					"never retry or replay a failed transaction, and a 503 is no safe-retry signal; "+
						"run the operation once and return its error")
			}
		}
	}
	ref := func(selector *ast.SelectorExpr) (string, string) {
		if ident, ok := selector.X.(*ast.Ident); ok {
			return imports[ident.Name], selector.Sel.Name
		}
		return "", selector.Sel.Name
	}

	runs := func(call *ast.CallExpr) bool {
		selector, ok := call.Fun.(*ast.SelectorExpr)
		if !ok {
			return false
		}
		importPath, name := ref(selector)
		return importPath == apiImport+"infra/postgres" && name == "RunInTransaction"
	}
	transactional := transactionalFuncs(file, runs)

	var stack []ast.Node
	ast.Inspect(file, func(node ast.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		stack = append(stack, node)

		switch node := node.(type) {
		case *ast.CallExpr:
			if (runs(node) || transactional[calleeName(node)]) && inLoop(stack) {
				report(node.Pos(), "transaction-retry",
					"never retry or replay a failed transaction, so open no transaction in a loop, directly or "+
						"through a helper; run it once and return its error")
			}
			selector, ok := node.Fun.(*ast.SelectorExpr)
			if !ok {
				break
			}
			importPath, name := ref(selector)
			begin := (importPath == "github.com/jackc/pgx/v5" && (name == "BeginFunc" || name == "BeginTxFunc")) ||
				(importPath == "" && (name == "Begin" || name == "BeginTx"))
			if begin && !in("infra/postgres/", "internal/test") {
				report(node.Pos(), "transaction-owner", transactionOwner)
			}
		case *ast.BinaryExpr:
			if (node.Op == token.EQL || node.Op == token.NEQ) && (isGuest(node.X) || isGuest(node.Y)) &&
				!in("internal/identity/") {
				report(node.Pos(), "actor-subject", actorSubject)
			}
		case *ast.CaseClause:
			for _, value := range node.List {
				if isGuest(value) && !in("internal/identity/") {
					report(value.Pos(), "actor-subject", actorSubject)
				}
			}
		case *ast.SelectorExpr:
			importPath, name := ref(node)
			switch {
			case importPath == apiImport+"infra/postgres" && (name == "RunInTransaction" || name == "RunReadOnly") &&
				!in("app/", "cmd/", "infra/postgres/", "internal/test"):
				report(node.Pos(), "transaction-owner", transactionOwner)
			case importPath == apiImport+"internal/identity" && name == "ParseSubject" &&
				rel != "transport/http/authentication.go":
				report(node.Pos(), "actor-subject", actorSubject)
			case importPath == apiImport+"internal/permissions" && (name == "Checker" || name == "NewChecker") &&
				!in("app/", "cmd/", "internal/permissions/", "features/authz/"):
				report(node.Pos(), "actor-authorization",
					"application operations authorize the actor with *permissions.Checker and *authz.Roles; "+
						"transport keeps only the shared ban gate and features take authorization facts as values")
			case strings.HasPrefix(importPath, apiImport+"features/") && strings.HasSuffix(name, "Repository") &&
				in("app/") && !in("app/tenantlifecycle/"):
				report(node.Pos(), "repository-in-app",
					"application operations call feature services, which validate inputs and sequence their own "+
						"repository calls; cmd/ constructs repositories")
			}
		}
		return true
	})
	return findings
}

const transactionOwner = "only the application (app/, or a cmd/ composition root) opens transactions and " +
	"coordinates locks across features; take the caller's transaction from the context"

const actorSubject = "only JWT authentication parses the token subject (identity.ParseSubject); " +
	"pass identity.Actor on and read it with identity.ActorID or identity.RequireActorID " +
	"instead of comparing with \"guest\" or re-parsing the account ID"

func isGuest(expr ast.Expr) bool {
	literal, ok := expr.(*ast.BasicLit)
	if !ok || literal.Kind != token.STRING {
		return false
	}
	value, err := strconv.Unquote(literal.Value)
	return err == nil && value == "guest"
}

// transactionalFuncs names the file's functions and methods that open a transaction, directly or through each other.
func transactionalFuncs(file *ast.File, runs func(*ast.CallExpr) bool) map[string]bool {
	names := map[string]bool{}
	for changed := true; changed; {
		changed = false
		for _, decl := range file.Decls {
			fn, ok := decl.(*ast.FuncDecl)
			if !ok || fn.Body == nil || names[fn.Name.Name] {
				continue
			}
			ast.Inspect(fn.Body, func(node ast.Node) bool {
				if call, ok := node.(*ast.CallExpr); ok && (runs(call) || names[calleeName(call)]) {
					names[fn.Name.Name], changed = true, true
				}
				return !names[fn.Name.Name]
			})
		}
	}
	return names
}

func calleeName(call *ast.CallExpr) string {
	switch fun := call.Fun.(type) {
	case *ast.Ident:
		return fun.Name
	case *ast.SelectorExpr:
		return fun.Sel.Name
	}
	return ""
}

func inLoop(stack []ast.Node) bool {
	node := stack[len(stack)-1]
	for _, ancestor := range stack[:len(stack)-1] {
		switch loop := ancestor.(type) {
		case *ast.ForStmt:
			return true
		case *ast.RangeStmt:
			if loop.Body.Pos() <= node.Pos() && node.End() <= loop.Body.End() {
				return true
			}
		}
	}
	return false
}

// testDoubles rejects mocking libraries: concrete providers are exercised through boundary tests and HTTP E2Es, and
// the single-implementation rule leaves no interface to mock outside internal/ ports and provider boundaries.
func testDoubles(file *ast.File) []finding {
	var findings []finding
	for _, spec := range file.Imports {
		importPath, _ := strconv.Unquote(spec.Path.Value)
		for _, library := range mockLibraries {
			if importPath == library || strings.HasPrefix(importPath, library+"/") {
				findings = append(findings, finding{
					pos:     spec.Pos(),
					rule:    "test-double",
					message: "exercise concrete providers through boundary tests and HTTP E2Es, not mocks",
				})
			}
		}
	}
	return findings
}
