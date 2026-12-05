package main

import (
	"go/ast"
	"go/token"
	"regexp"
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
		apiDir + "infra/postgres/",
		apiDir + "infra/smtp/",
	}
	tokenUsers      = []string{apiDir, "services/common/"}
	featureSetField = regexp.MustCompile(
		`^((Actor|Requester|Admin|Caller)[A-Z0-9]\w*|Now|RecordedAt|BusinessTime|BusinessYear|CurrentYear)$`,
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
	ast.Inspect(s.file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.CompositeLit:
			if zeroTxContext && s.is(node.Type, postgresPackage, "TxContext") {
				s.report(node.Pos(), "tx-context-zero", txContextMessage)
			}
		case *ast.ValueSpec:
			if zeroTxContext && len(node.Values) == 0 && s.is(node.Type, postgresPackage, "TxContext") {
				s.report(node.Pos(), "tx-context-zero", txContextMessage)
			}
		case *ast.CallExpr:
			if zeroTxContext && isIdent(node.Fun, "new") && len(node.Args) == 1 &&
				s.is(node.Args[0], postgresPackage, "TxContext") {
				s.report(node.Pos(), "tx-context-zero", txContextMessage)
			}
			if isSelectorNamed(node.Fun, "Reveal") && len(node.Args) == 0 && !s.test && !hasPrefix(rel, revealers) {
				s.report(node.Pos(), "secret-reveal",
					"pass the postgresconfig.Secret to its provider; only infra/postgres, infra/smtp, the migration "+
						"tools and postgresconfig reveal it")
			}
			if s.is(node.Fun, s2sPackage, "WithTokenPath") {
				return false
			}
		case *ast.BasicLit:
			text, ok := stringLiteral(node)
			if ok && !tags[node] && strings.HasPrefix(text, "/var/run/secrets/") && tokenUser(s, rel) {
				s.report(node.Pos(), "service-token", serviceTokenMessage)
			}
		case *ast.SelectorExpr:
			if node.Sel.Name == "ServiceAccountTokenPath" && tokenUser(s, rel) &&
				rel != apiDir+"cmd/tadoku-api/config.go" {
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
	txContextMessage    = "only postgres.RunInTransaction makes a TxContext; a zero one panics on first use"
	serviceTokenMessage = "only s2s reads the projected service account token, to exchange it at Oathkeeper " +
		"for a target-scoped service JWT; pass the path with s2s.WithTokenPath"
)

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
				if isSelectorNamed(inner.Fun, "Go") {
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
