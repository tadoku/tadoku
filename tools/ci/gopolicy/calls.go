package main

import (
	"go/ast"
	"strconv"
	"strings"
)

var uuidGenerators = map[string]bool{
	"New":                 true,
	"NewRandom":           true,
	"NewRandomFromReader": true,
	"NewString":           true,
	"NewV7":               true,
	"NewV7FromReader":     true,
}

func analyzeCalls(rel string, file *ast.File) []finding {
	test := strings.HasSuffix(rel, "_test.go")
	generatesIDs := !test &&
		!strings.Contains(rel, "/internal/test") &&
		!strings.HasPrefix(rel, "services/tadoku-api/internal/uuidx/")
	uuidName := ""
	for _, spec := range file.Imports {
		if importPath, _ := strconv.Unquote(spec.Path.Value); importPath == "github.com/google/uuid" {
			uuidName = "uuid"
			if spec.Name != nil {
				uuidName = spec.Name.Name
			}
		}
	}

	var findings []finding
	ast.Inspect(file, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok {
			return true
		}
		selector, ok := call.Fun.(*ast.SelectorExpr)
		if !ok {
			return true
		}
		method := selector.Sel.Name
		switch {
		case generatesIDs && uuidName != "" && isIdent(selector.X, uuidName) && uuidGenerators[method]:
			findings = append(findings, finding{
				pos:  call.Pos(),
				rule: "uuid-outside-uuidx",
				message: "create IDs with internal/uuidx.New(ctx) or uuidx.NewV7(ctx) " +
					"so tests can attach a deterministic source",
			})
		case test && (method == "Skip" || method == "Skipf" || method == "SkipNow"):
			findings = append(findings, finding{
				pos:     call.Pos(),
				rule:    "test-skip",
				message: "tests fail instead of skipping; require the dependency (see tools/test-services.sh)",
			})
		}
		return true
	})
	return findings
}

func isIdent(expr ast.Expr, name string) bool {
	ident, ok := expr.(*ast.Ident)
	return ok && ident.Name == name
}
