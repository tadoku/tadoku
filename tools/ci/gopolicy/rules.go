package main

import (
	"go/ast"
	"go/token"
	"path"
	"regexp"
	"slices"
	"strconv"
	"strings"
)

const (
	apiDir    = "services/tadoku-api/"
	apiModule = "github.com/tadoku/tadoku/services/tadoku-api/"
)

var (
	realTimeFiles = []string{
		"cmd/", "infra/", "internal/featureflags/", "internal/test", "internal/timex/",
		"app/api/identity_settings.go", "app/worker/runtime.go", "transport/http/observability.go",
	}
	featureFlagWiring = setOf(
		"cmd/tadoku-api/main.go",
		"infra/flipt/client.go",
		"infra/flipt/provider.go",
		"internal/testflipt/fixture.go",
	)
	providerConstructors = map[string]func(string) bool{
		"github.com/jackc/pgx/v5":         func(name string) bool { return strings.HasPrefix(name, "Connect") },
		"github.com/jackc/pgx/v5/pgxpool": func(name string) bool { return strings.HasPrefix(name, "New") },
		"github.com/valkey-io/valkey-go":  func(name string) bool { return name == "NewClient" },
		"go.flipt.io/flipt-client":        func(name string) bool { return name == "NewClient" },
		"github.com/tadoku/tadoku/services/common/client/s2s": func(name string) bool {
			return name == "NewClient"
		},
		apiModule + "infra/postgres": func(name string) bool { return name == "Open" },
	}
	impureDomainImports = map[string]bool{
		"context":                    true,
		"database/sql":               true,
		"net":                        true,
		"net/http":                   true,
		"os":                         true,
		apiModule + "internal/timex": true,
	}
	assertionFrameworks = []string{
		"github.com/stretchr/testify", "github.com/onsi/gomega", "github.com/onsi/ginkgo",
		"gopkg.in/check.v1", "github.com/matryer/is", "gotest.tools",
	}
	jwtLibraries = []string{"github.com/golang-jwt/", "github.com/lestrrat-go/jwx", "github.com/go-jose/"}
	banGate      = setOf(
		"Admission",
		"BanState",
		"BanUnknown",
		"Banned",
		"ConfirmedBan",
		"IsBanned",
		"WithBanState",
	)
	permissionHandle = setOf(
		"MustDefine",
		"MustObjectRelation",
		"MustObjectRelationOf",
		"MustPermit",
		"MustSetRelation",
		"MustSetRelationOf",
		"MustUserRelation",
	)
	logMethods      = setOf("Debug", "Error", "Info", "Warn")
	formMethods     = setOf("FormFile", "FormValue", "ParseForm", "ParseMultipartForm", "PostFormValue")
	singleChecks    = setOf("Allowed", "AllowedFor", "Require")
	iterationScoped = setOf("Body", "rows")
	sessionTenant   = regexp.MustCompile(`(?i)set_config\([^)]*,\s*false\s*\)|\bset\s+(session\s+)?tadoku\.`)
	categoryText    = regexp.MustCompile(`^(?i)(not found|forbidden|conflict|invalid input|unauthorized|unavailable)\b`)
	formatVerb      = regexp.MustCompile(`%[-+# 0-9.]*[a-zA-Z%]`)
	jobVersion      = regexp.MustCompile(`^(.+)V([0-9]+)$`)
	validateName    = regexp.MustCompile(`^[Vv]alidate([A-Z]|$)`)
	vagueValidation = regexp.MustCompile(`^([Ss]anitize|[Cc]lean([A-Z]|$))`)
)

type source struct {
	rel     string
	api     bool
	test    bool
	file    *ast.File
	imports map[string]string
	out     []finding
}

func (s *source) report(pos token.Pos, rule, message string) {
	s.out = append(s.out, finding{pos: pos, rule: rule, message: message})
}

func (s *source) in(prefixes ...string) bool {
	for _, prefix := range prefixes {
		if strings.HasPrefix(s.rel, prefix) {
			return true
		}
	}
	return false
}

// ref reports the import path and name of a pkg.Name selector.
func (s *source) ref(expr ast.Expr) (string, string) {
	selector, ok := expr.(*ast.SelectorExpr)
	if !ok {
		return "", ""
	}
	ident, ok := selector.X.(*ast.Ident)
	if !ok || ident.Obj != nil {
		return "", ""
	}
	return s.imports[ident.Name], selector.Sel.Name
}

func (s *source) is(expr ast.Expr, importPath string, names ...string) bool {
	got, name := s.ref(expr)
	if got != importPath {
		return false
	}
	for _, want := range names {
		if name == want {
			return true
		}
	}
	return len(names) == 0
}

func newSource(rel string, file *ast.File) *source {
	s := &source{rel: rel, test: strings.HasSuffix(rel, "_test.go"), file: file, imports: map[string]string{}}
	if strings.HasPrefix(rel, apiDir) {
		s.api, s.rel = true, strings.TrimPrefix(rel, apiDir)
	}
	for _, spec := range file.Imports {
		importPath, _ := strconv.Unquote(spec.Path.Value)
		name := path.Base(importPath)
		switch {
		case spec.Name != nil:
			name = spec.Name.Name
		case strings.HasSuffix(importPath, "/v2") ||
			strings.HasSuffix(importPath, "/v4") ||
			strings.HasSuffix(importPath, "/v5"):
			name = path.Base(path.Dir(importPath))
		case importPath == "github.com/valkey-io/valkey-go":
			name = "valkey"
		case importPath == "go.flipt.io/flipt-client":
			name = "flipt"
		}
		s.imports[name] = importPath
	}
	return s
}

func analyzeRules(rel string, file *ast.File) []finding {
	s := newSource(rel, file)
	for _, spec := range file.Imports {
		importPath, _ := strconv.Unquote(spec.Path.Value)
		for _, framework := range assertionFrameworks {
			if strings.HasPrefix(importPath, framework) {
				s.report(
					spec.Pos(),
					"assertion-framework",
					"use the standard testing package: t.Fatalf for prerequisites, t.Errorf for checks",
				)
			}
		}
	}
	switch {
	case s.api && s.test:
		testRules(s)
	case s.api:
		apiRules(s)
	case strings.HasPrefix(rel, "services/common/") && !s.test:
		ast.Inspect(file, func(node ast.Node) bool {
			if call, ok := node.(*ast.CallExpr); ok && s.is(call.Fun, "time", "Now") {
				s.report(
					call.Pos(),
					"real-time",
					"give the struct an unexported now func() time.Time field defaulting to time.Now",
				)
			}
			return true
		})
	}
	if strings.HasPrefix(rel, "services/") {
		typeRules(s, rel)
	}
	return s.out
}

func apiRules(s *source) {
	importRules(s)
	declarationRules(s)
	interfaceRules(s)
	productionRoutes(s)
	if s.permissionsFile() {
		permissionHelpers(s)
	}
	var stack []ast.Node
	ast.Inspect(s.file, func(node ast.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		stack = append(stack, node)
		switch node := node.(type) {
		case *ast.SelectorExpr:
			referenceRules(s, node)
		case *ast.CallExpr:
			callRules(s, node, stack)
		case *ast.CompositeLit:
			literalRules(s, node)
		case *ast.AssignStmt:
			for _, lhs := range node.Lhs {
				if selector, ok := lhs.(*ast.SelectorExpr); ok && selector.Sel.Name == "Body" &&
					s.in("transport/") && s.rel != "transport/http/request_body_limit.go" {
					s.report(
						lhs.Pos(),
						"request-body",
						"only transport/http/request_body_limit.go wraps the request body",
					)
				}
				if index, ok := lhs.(*ast.IndexExpr); ok && isSelectorNamed(index.X, "RuntimeParams") {
					if text, ok := stringLiteral(index.Index); ok && strings.HasPrefix(text, "tadoku.") {
						s.report(
							lhs.Pos(),
							"session-tenant",
							"set the tenant per transaction with set_config(..., true), never per session",
						)
					}
				}
			}
		case *ast.BasicLit:
			if text, ok := stringLiteral(node); ok && sessionTenant.MatchString(text) {
				s.report(
					node.Pos(),
					"session-tenant",
					"set the tenant per transaction with set_config(..., true), never per session",
				)
			}
		case *ast.IfStmt:
			if s.in("transport/") && checksAbsentBody(node.Cond) && slices.ContainsFunc(node.Body.List, s.rejects) {
				s.report(node.Pos(), "absent-body", "pass an absent optional body to the application as zero values")
			}
		case *ast.RangeStmt, *ast.ForStmt:
			ast.Inspect(node, func(inner ast.Node) bool {
				call, ok := inner.(*ast.CallExpr)
				if !ok {
					return true
				}
				if selector, ok := call.Fun.(*ast.SelectorExpr); ok && singleChecks[selector.Sel.Name] &&
					isChecker(selector.X) {
					s.report(
						call.Pos(),
						"check-in-loop",
						"check many objects or users with AllowedEach or AllowedForEach",
					)
				}
				return true
			})
		}
		return true
	})
	if s.in("features/") {
		jobVersions(s)
	}
}

func permissionHelpers(s *source) {
	for _, decl := range s.file.Decls {
		function, ok := decl.(*ast.FuncDecl)
		if !ok || !function.Name.IsExported() || function.Recv != nil {
			continue
		}
		for _, param := range function.Type.Params.List {
			if isIdent(param.Type, "string") {
				s.report(param.Pos(), "permission-vocabulary",
					"exported permission helpers take typed IDs, so call sites never spell an object ID")
			}
		}
	}
}

func checksAbsentBody(cond ast.Expr) bool {
	found := false
	ast.Inspect(cond, func(node ast.Node) bool {
		binary, ok := node.(*ast.BinaryExpr)
		if ok && binary.Op == token.EQL && isSelectorNamed(binary.X, "Body") && isIdent(binary.Y, "nil") {
			found = true
		}
		return !found
	})
	return found
}

func isChecker(expr ast.Expr) bool {
	name := strings.ToLower(lastName(expr))
	return strings.Contains(name, "checker") || name == "permissions"
}

func isLogger(expr ast.Expr) bool {
	name := strings.ToLower(lastName(expr))
	return strings.HasSuffix(name, "logger") || name == "log"
}

func isHandle(expr ast.Expr) bool {
	name := strings.ToLower(lastName(expr))
	return strings.HasSuffix(name, "permit") || strings.HasSuffix(name, "relation")
}

func (s *source) rejects(statement ast.Stmt) bool {
	ret, ok := statement.(*ast.ReturnStmt)
	if !ok {
		return false
	}
	for _, result := range ret.Results {
		switch result := result.(type) {
		case *ast.CompositeLit:
			if strings.Contains(lastName(result.Type), "400") {
				return true
			}
		case *ast.CallExpr:
			importPath, name := s.ref(result.Fun)
			if importPath == apiModule+"internal/errx" || importPath == "errors" && name == "New" ||
				importPath == "fmt" && name == "Errorf" {
				return true
			}
		}
	}
	return false
}

func setOf(names ...string) map[string]bool {
	set := make(map[string]bool, len(names))
	for _, name := range names {
		set[name] = true
	}
	return set
}

func importRules(s *source) {
	for _, spec := range s.file.Imports {
		importPath, _ := strconv.Unquote(spec.Path.Value)
		switch {
		case s.in("domain/") && impureDomainImports[importPath]:
			s.report(
				spec.Pos(),
				"domain-purity",
				"shared domain rules stay pure: take the instant and values as parameters, no context or I/O",
			)
		case (importPath == "math/rand" || importPath == "math/rand/v2") && s.rel != "app/worker/runtime.go":
			s.report(spec.Pos(), "math-rand", "read crypto/rand for tokens and secrets, internal/uuidx for IDs")
		case importPath == apiModule+"internal/featureflags" && !s.in("app/") && !featureFlagWiring[s.rel]:
			s.report(spec.Pos(), "feature-flags",
				"evaluate flags in app/ and either gate the request there or pass the decision to the feature")
		case importPath == "encoding/xml":
			s.report(spec.Pos(), "request-body", "the API accepts JSON only; no XML adapters")
		case importPath == "github.com/jackc/pgerrcode" && !s.in("infra/postgres/"):
			s.report(spec.Pos(), "sqlstate", "check SQLSTATEs through infra/postgres helpers in a repository")
		}
		for _, library := range jwtLibraries {
			if strings.HasPrefix(importPath, library) && s.rel != "transport/http/authentication.go" {
				s.report(
					spec.Pos(),
					"jwt-parse",
					"only transport/http/authentication.go parses tokens; read identity.Actor from the context",
				)
			}
		}
	}
}

func referenceRules(s *source, selector *ast.SelectorExpr) {
	importPath, name := s.ref(selector)
	switch {
	case importPath == "":
	case importPath == "time" && (name == "Now" || name == "Since" || name == "Until") && !s.in(realTimeFiles...):
		s.report(selector.Pos(), "business-time",
			"read business time with timex.Now(ctx), or take the instant as a parameter; "+
				"real-time reads belong in an allowlisted file")
	case importPath == "context" && (name == "Background" || name == "TODO") && !s.in("cmd/", "internal/test"):
		s.report(
			selector.Pos(),
			"context-background",
			"derive follow-up contexts with context.WithoutCancel(ctx) so business time and IDs carry over",
		)
	case providerConstructors[importPath] != nil &&
		providerConstructors[importPath](name) &&
		!s.in("cmd/", "infra/", "internal/test"):
		s.report(
			selector.Pos(),
			"provider-client",
			"only cmd/ composition roots and infra/ constructors build provider clients",
		)
	case importPath == "github.com/jackc/pgx/v5" &&
		name == "ErrNoRows" &&
		!s.in("infra/postgres/", "internal/test") &&
		!s.importsPrefix(apiModule+"generated/sqlc/"):
		s.report(
			selector.Pos(),
			"no-rows",
			"the repository that runs the query translates pgx.ErrNoRows into the operation's error",
		)
	case importPath == apiModule+"internal/uuidx" && strings.HasPrefix(name, "New") && s.in("app/"):
		s.report(
			selector.Pos(),
			"id-allocation",
			"the owning feature allocates IDs and builds stored state; the application passes values",
		)
	case importPath == "github.com/jackc/pgx/v5/pgconn" && name == "PgError" && !s.in("infra/postgres/"):
		s.report(selector.Pos(), "sqlstate", "check SQLSTATEs through infra/postgres helpers in a repository")
	case importPath == apiModule+"internal/permissions" && banGate[name] &&
		s.rel != "transport/http/banned_users.go" && !s.in("features/authz/"):
		s.report(selector.Pos(), "ban-gate", "the shared ban middleware is the only ban gate; do not repeat it")
	case importPath == apiModule+"internal/permissions" && (name == "Checker" || name == "Relationships") &&
		s.in("features/") && !s.in("features/authz/"):
		s.report(
			selector.Pos(),
			"permission-runtime",
			"only authz holds the permission runtime; take the facts as values",
		)
	}
}

func (s *source) permissionsFile() bool {
	return s.in("features/") && strings.HasSuffix(s.rel, "/"+path.Base(path.Dir(s.rel))+"_permissions.go")
}

func (s *source) importsPrefix(prefix string) bool {
	for _, importPath := range s.imports {
		if strings.HasPrefix(importPath, prefix) {
			return true
		}
	}
	return false
}

func callRules(s *source, call *ast.CallExpr, stack []ast.Node) {
	selector, ok := call.Fun.(*ast.SelectorExpr)
	if !ok {
		return
	}
	method := selector.Sel.Name
	switch {
	case logMethods[method] && s.in("app/", "features/", "infra/", "transport/") &&
		(s.is(selector, "log/slog") || isLogger(selector.X)):
		s.report(call.Pos(), "context-logging", "log with "+method+"Context(ctx, ...) so lines carry the tenant")
	case formMethods[method] && s.in("transport/"):
		s.report(call.Pos(), "request-body", "the API accepts JSON only; no form adapters")
	case s.is(selector, apiModule+"internal/tenant", "WithKey") && len(call.Args) == 2 &&
		!s.in("cmd/", "app/tenantlifecycle/", "internal/test", "features/authz/roles.go"):
		inner, ok := call.Args[1].(*ast.CallExpr)
		if ok && len(inner.Args) == 0 && s.is(inner.Fun, apiModule+"internal/tenant") {
			s.report(
				call.Pos(),
				"constant-tenant",
				"run with the caller's or job's tenant; never supply a default tenant",
			)
		}
	case s.is(selector, "fmt", "Errorf"):
		errorf(s, call)
	case permissionHandle[method] && !s.in("internal/permissions/"):
		inFunction := false
		for _, node := range stack {
			if _, ok := node.(*ast.FuncDecl); ok {
				inFunction = true
			}
		}
		if inFunction || !s.permissionsFile() {
			s.report(call.Pos(), "permission-vocabulary",
				"declare namespaces and handles in package-level variables in features/<f>/<f>_permissions.go")
		}
	case method == "On" && s.in("app/", "features/") && !s.permissionsFile() && isHandle(selector.X):
		s.report(call.Pos(), "permission-vocabulary",
			"build checks and relationships with the typed helpers in features/<f>/<f>_permissions.go")
	case method == "WithLabelValues" || method == "With":
		for _, arg := range call.Args {
			if inner, ok := arg.(*ast.CallExpr); ok && isSelectorNamed(inner.Fun, "String") &&
				strings.Contains(strings.ToLower(lastName(inner.Fun.(*ast.SelectorExpr).X)), "tenant") {
				s.report(arg.Pos(), "metric-tenant", "label metrics with tenant_kind, never the full tenant key")
			}
		}
	}
	if strings.HasSuffix(method, "Vec") {
		for _, arg := range call.Args {
			if list, ok := arg.(*ast.CompositeLit); ok {
				for _, element := range list.Elts {
					if text, ok := stringLiteral(element); ok && (text == "tenant" || text == "tenant_key") {
						s.report(
							element.Pos(),
							"metric-tenant",
							"label metrics with tenant_kind, never the full tenant key",
						)
					}
				}
			}
		}
	}
}

func literalRules(s *source, literal *ast.CompositeLit) {
	if s.in("app/", "transport/") && s.is(literal.Type, apiModule+"domain/jobs") {
		s.report(
			literal.Pos(),
			"job-construction",
			"the producing feature returns the typed job; the application passes it through",
		)
	}
	if s.in("transport/") && strings.HasSuffix(lastName(literal.Type), "400JSONResponse") {
		s.report(literal.Pos(), "absent-body", "pass an absent optional body to the application as zero values")
	}
}

func jobVersions(s *source) {
	for _, decl := range s.file.Decls {
		function, ok := decl.(*ast.FuncDecl)
		if !ok || function.Body == nil {
			continue
		}
		versions := map[string]string{}
		ast.Inspect(function.Body, func(node ast.Node) bool {
			literal, ok := node.(*ast.CompositeLit)
			if !ok || !s.is(literal.Type, apiModule+"domain/jobs") {
				return true
			}
			match := jobVersion.FindStringSubmatch(lastName(literal.Type))
			if match == nil {
				return true
			}
			if seen, ok := versions[match[1]]; ok && seen != match[2] {
				s.report(literal.Pos(), "job-versions", "enqueue one version of a job per business action")
			}
			versions[match[1]] = match[2]
			return true
		})
	}
}

func isSelectorNamed(expr ast.Expr, name string) bool {
	selector, ok := expr.(*ast.SelectorExpr)
	return ok && selector.Sel.Name == name
}

func starOf(expr ast.Expr) ast.Expr {
	if star, ok := expr.(*ast.StarExpr); ok {
		return star.X
	}
	return nil
}

func lastName(expr ast.Expr) string {
	switch expr := expr.(type) {
	case *ast.Ident:
		return expr.Name
	case *ast.SelectorExpr:
		return expr.Sel.Name
	case *ast.StarExpr:
		return lastName(expr.X)
	case *ast.CallExpr:
		return lastName(expr.Fun)
	}
	return ""
}

func exprString(expr ast.Expr) string {
	switch expr := expr.(type) {
	case *ast.Ident:
		return expr.Name
	case *ast.SelectorExpr:
		return exprString(expr.X) + "." + expr.Sel.Name
	case *ast.CallExpr:
		return exprString(expr.Fun) + "()"
	}
	return "?"
}

func stringLiteral(expr ast.Expr) (string, bool) {
	literal, ok := expr.(*ast.BasicLit)
	if !ok || literal.Kind != token.STRING {
		return "", false
	}
	text, err := strconv.Unquote(literal.Value)
	return text, err == nil
}
