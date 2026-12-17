package main

import (
	"go/ast"
	"go/token"
	"regexp"
	"slices"
	"strings"
)

const (
	postgresPackage = apiModule + "infra/postgres"
	s2sPackage      = "github.com/tadoku/tadoku/services/common/client/s2s"
)

var (
	revealers = []string{
		"services/common/migrate-recovery/",
		"services/common/migrate-runner/",
		"services/common/postgresconfig/",
		apiDir + "infra/discord/",
		apiDir + "infra/postgres/",
		apiDir + "infra/smtp/",
	}
	tokenUsers      = []string{apiDir, "services/common/"}
	featureSetField = regexp.MustCompile(
		`^((Actor|Requester|Caller)([A-Z0-9]\w*)?|Admin(ID|UserID)` +
			`|Now|RecordedAt|BusinessTime|BusinessYear|CurrentYear)$`,
	)
)

// typeRules keeps the escapes out of types that make the wrong thing impossible: a zero postgres.TxContext, a
// postgresconfig.Secret revealed outside revealers (which hand the plaintext straight to the PostgreSQL pool, the SMTP
// client or the migration tool), Tadoku API's projected service account token read outside s2s, request fields
// holding the verified actor or business time, and goroutines on a transaction.
func typeRules(s *source, rel string) {
	tags := map[*ast.BasicLit]bool{}
	ast.Inspect(s.file, func(node ast.Node) bool {
		if field, ok := node.(*ast.Field); ok && field.Tag != nil {
			tags[field.Tag] = true
		}
		return true
	})
	zeroTxContext := !s.in("infra/postgres/") && rel != apiDir+"features/jobqueue/jobqueue_service_test.go"
	zeroFields := func(fields *ast.FieldList, named bool) {
		for _, field := range fields.List {
			if (!named || len(field.Names) > 0) && s.is(field.Type, postgresPackage, "TxContext") {
				s.report(field.Pos(), "tx-context-zero", txContextMessage)
			}
		}
	}
	normalized := map[ast.Expr]bool{}
	var stack []ast.Node
	ast.Inspect(s.file, func(node ast.Node) bool {
		if node == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		parent, grandparent := ast.Node(nil), ast.Node(nil)
		if len(stack) > 0 {
			parent = stack[len(stack)-1]
		}
		if len(stack) > 1 {
			grandparent = stack[len(stack)-2]
		}
		stack = append(stack, node)
		switch node := node.(type) {
		case *ast.CompositeLit:
			if zeroTxContext && s.is(node.Type, postgresPackage, "TxContext") {
				s.report(node.Pos(), "tx-context-zero", txContextMessage)
			}
		case *ast.ValueSpec:
			if zeroTxContext && len(node.Values) == 0 && s.is(node.Type, postgresPackage, "TxContext") {
				s.report(node.Pos(), "tx-context-zero", txContextMessage)
			}
		case *ast.FuncType:
			if zeroTxContext && node.Results != nil {
				zeroFields(node.Results, true)
			}
		case *ast.StructType:
			if zeroTxContext {
				zeroFields(node.Fields, false)
			}
		case *ast.CallExpr:
			if zeroTxContext && isIdent(node.Fun, "new") && len(node.Args) == 1 &&
				s.is(node.Args[0], postgresPackage, "TxContext") {
				s.report(node.Pos(), "tx-context-zero", txContextMessage)
			}
			if isSelectorNamed(node.Fun, "Reveal") && len(node.Args) == 0 && !s.test && !hasPrefix(rel, revealers) {
				s.report(node.Pos(), "secret-reveal", revealMessage)
			}
			if isSelectorNamed(node.Fun, "Reveal") && len(node.Args) == 0 && !s.test && hasPrefix(rel, revealers) &&
				!strings.HasPrefix(rel, "services/common/postgresconfig/") &&
				!s.revealConsumer(parent, grandparent, node) &&
				!s.writesTextCall(parent) {
				s.report(node.Pos(), "secret-reveal",
					"hand a revealed secret straight to pgxpool.ParseConfig, smtp.PlainAuth, url.Parse, "+
						"http.NewRequestWithContext, the migration factory or a strings.TrimSpace emptiness check")
			}
			if !s.test && hasPrefix(rel, revealers) && s.writesText(node) {
				ast.Inspect(node, func(inner ast.Node) bool {
					if call, ok := inner.(*ast.CallExpr); ok && isSelectorNamed(call.Fun, "Reveal") {
						s.report(call.Pos(), "secret-reveal", "never log or format a revealed secret")
					}
					return true
				})
			}
		case *ast.BasicLit:
			text, ok := stringLiteral(node)
			if ok && !tags[node] && tokenUser(s, rel) &&
				(strings.HasPrefix(text, "/var/run/secrets/tokens/") ||
					strings.HasSuffix(text, "/serviceaccount/token") ||
					strings.Contains(strings.ToLower(text), "service_account_token_path")) {
				s.report(node.Pos(), "service-token", serviceTokenMessage)
			}
		case *ast.AssignStmt:
			for i, lhs := range node.Lhs {
				if isSelectorNamed(lhs, "ServiceAccountTokenPath") && i < len(node.Rhs) {
					if call, ok := node.Rhs[i].(*ast.CallExpr); ok && s.is(call.Fun, "strings", "TrimSpace") &&
						len(call.Args) == 1 && isSelectorNamed(call.Args[0], "ServiceAccountTokenPath") {
						normalized[call.Args[0]] = true
					}
				}
			}
		case *ast.SelectorExpr:
			if node.Sel.Name == "Reveal" && !s.test && !strings.HasPrefix(rel, "services/common/postgresconfig/") {
				if call, ok := parent.(*ast.CallExpr); !ok || call.Fun != node {
					s.report(node.Pos(), "secret-reveal", revealMessage)
				}
			}
			if node.Sel.Name == "ServiceAccountTokenPath" && tokenUser(s, rel) && !normalized[node] &&
				!s.validatesTokenPath(node, parent) {
				s.report(node.Pos(), "service-token", serviceTokenMessage)
			}
		}
		return true
	})
	if s.api && !s.test {
		if s.in("features/") {
			featureRequests(s)
		}
		if !s.in("infra/postgres/") {
			transactionParallel(s)
		}
	}
}

const (
	revealMessage = "pass the postgresconfig.Secret to its provider; only infra/postgres, infra/smtp, " +
		"infra/discord, the migration tools and postgresconfig reveal it"
	txContextMessage    = "only postgres.RunInTransaction makes a TxContext; a zero one panics on first use"
	serviceTokenMessage = "only s2s reads the projected service account token, to exchange it at Oathkeeper " +
		"for a target-scoped service JWT; pass the path with s2s.WithTokenPath"
)

// writesText reports a call that logs, formats or builds an error message, where a revealed secret would leak.
func (s *source) writesText(call *ast.CallExpr) bool {
	importPath, name := s.ref(call.Fun)
	switch {
	case importPath == "fmt" || importPath == "log" || importPath == "log/slog":
		return true
	case importPath == "errors" && name == "New":
		return true
	}
	selector, ok := call.Fun.(*ast.SelectorExpr)
	return ok && isLogger(selector.X) &&
		(logMethods[selector.Sel.Name] || logMethods[strings.TrimSuffix(selector.Sel.Name, "Context")])
}

// validatesTokenPath reports a use of the configured token path that only assigns or validates it, or hands it to
// s2s.WithTokenPath; typeRules allows the trim that normalizes it in place separately.
func (s *source) validatesTokenPath(path *ast.SelectorExpr, parent ast.Node) bool {
	switch parent := parent.(type) {
	case *ast.AssignStmt:
		return slices.Contains(parent.Lhs, ast.Expr(path))
	case *ast.CallExpr:
		return s.is(parent.Fun, s2sPackage, "WithTokenPath") || isIdent(parent.Fun, "notBlank")
	}
	return false
}

func (s *source) writesTextCall(node ast.Node) bool {
	call, ok := node.(*ast.CallExpr)
	return ok && s.writesText(call)
}

// revealConsumer reports whether call, a Reveal, is an argument of parent, a call to a consumer that needs the
// plaintext: the PostgreSQL pool configuration, SMTP authentication, a migration factory, or strings.TrimSpace whose
// result grandparent only compares with "".
func (s *source) revealConsumer(parent, grandparent ast.Node, call *ast.CallExpr) bool {
	outer, ok := parent.(*ast.CallExpr)
	if !ok || !slices.Contains(outer.Args, ast.Expr(call)) {
		return false
	}
	if s.is(outer.Fun, "strings", "TrimSpace") {
		check, ok := grandparent.(*ast.BinaryExpr)
		empty := func(expr ast.Expr) bool { text, ok := stringLiteral(expr); return ok && text == "" }
		return ok && (check.Op == token.EQL || check.Op == token.NEQ) && (empty(check.X) || empty(check.Y))
	}
	return s.is(outer.Fun, "github.com/jackc/pgx/v5/pgxpool", "ParseConfig") ||
		s.is(outer.Fun, "net/smtp", "PlainAuth") ||
		s.is(outer.Fun, "net/url", "Parse") ||
		s.is(outer.Fun, "net/http", "NewRequestWithContext") ||
		isIdent(outer.Fun, "factory")
}

func tokenUser(s *source, rel string) bool {
	return !s.test && hasPrefix(rel, tokenUsers) && !strings.HasPrefix(rel, "services/common/client/s2s/")
}

func hasPrefix(rel string, prefixes []string) bool {
	for _, prefix := range prefixes {
		if strings.HasPrefix(rel, prefix) {
			return true
		}
	}
	return false
}

// featureRequests flags exported fields of a feature's *Request types that hold the verified actor or business
// time: clients set a request's exported fields.
func featureRequests(s *source) {
	ast.Inspect(s.file, func(node ast.Node) bool {
		spec, ok := node.(*ast.TypeSpec)
		if !ok || !strings.HasSuffix(spec.Name.Name, "Request") {
			return true
		}
		if structType, ok := spec.Type.(*ast.StructType); ok {
			for _, field := range structType.Fields.List {
				for _, name := range field.Names {
					if featureSetField.MatchString(name.Name) {
						s.report(name.Pos(), "feature-request",
							"read the actor and business time from the context; a field only the feature sets "+
								"is unexported with a getter")
					}
				}
			}
		}
		return true
	})
}

// transactionParallel flags goroutines in functions that take a postgres.TxContext, including RunInTransaction
// callbacks: SQL on one transaction never runs in parallel.
func transactionParallel(s *source) {
	seen := map[token.Pos]bool{}
	ast.Inspect(s.file, func(node ast.Node) bool {
		var function *ast.FuncType
		var body *ast.BlockStmt
		switch node := node.(type) {
		case *ast.FuncDecl:
			function, body = node.Type, node.Body
		case *ast.FuncLit:
			function, body = node.Type, node.Body
		}
		if body == nil || !takesTxContext(s, function) {
			return true
		}
		ast.Inspect(body, func(inner ast.Node) bool {
			var pos token.Pos
			switch inner := inner.(type) {
			case *ast.GoStmt:
				pos = inner.Pos()
			case *ast.CallExpr:
				if selector, ok := inner.Fun.(*ast.SelectorExpr); ok && selector.Sel.Name == "Go" &&
					(strings.Contains(strings.ToLower(lastName(selector.X)), "group") ||
						strings.HasSuffix(strings.ToLower(lastName(selector.X)), "wg")) {
					pos = inner.Pos()
				}
			}
			if pos.IsValid() && !seen[pos] {
				seen[pos] = true
				s.report(pos, "transaction-parallel",
					"finish transaction work sequentially; never run SQL on one transaction in parallel")
			}
			return true
		})
		return true
	})
}

func takesTxContext(s *source, function *ast.FuncType) bool {
	for _, param := range function.Params.List {
		if s.is(param.Type, postgresPackage, "TxContext") {
			return true
		}
	}
	return false
}
