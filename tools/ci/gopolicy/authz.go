package main

import (
	"go/ast"
	"path"
	"strconv"
	"strings"
)

const featureIdentity = "github.com/tadoku/tadoku/services/tadoku-api/features/identity"

var identityMutationHandles = map[string]bool{
	"Service":       true,
	"NewService":    true,
	"Deletion":      true,
	"NewDeletion":   true,
	"Expiry":        true,
	"NewExpiry":     true,
	"Repository":    true,
	"NewRepository": true,
	"Throttle":      true,
	"NewThrottle":   true,
}

func analyzeAuthz(rel string, file *ast.File) []finding {
	if strings.HasSuffix(rel, "_test.go") {
		return nil
	}
	checksSubjects := strings.HasPrefix(rel, "services/tadoku-api/features/authz/") ||
		strings.HasPrefix(rel, "services/tadoku-api/internal/permissions/")
	identityName := ""
	if strings.HasPrefix(rel, "services/tadoku-api/features/") &&
		!strings.HasPrefix(rel, "services/tadoku-api/features/identity/") {
		for _, spec := range file.Imports {
			if importPath, _ := strconv.Unquote(spec.Path.Value); importPath == featureIdentity {
				identityName = path.Base(importPath)
				if spec.Name != nil {
					identityName = spec.Name.Name
				}
			}
		}
	}

	var findings []finding
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.CallExpr:
			selector, ok := node.Fun.(*ast.SelectorExpr)
			method := ""
			if ok {
				method = selector.Sel.Name
			}
			if !checksSubjects && (method == "AllowedFor" || method == "AllowedForEach") {
				findings = append(findings, finding{
					pos:  node.Pos(),
					rule: "subject-check-outside-authz",
					message: "AllowedFor and AllowedForEach read no request identity and never authorize the actor; " +
						"read roles through features/authz and authorize the actor with Checker.Require or Allowed",
				})
			}
		case *ast.SelectorExpr:
			if identityName != "" && isIdent(node.X, identityName) && identityMutationHandles[node.Sel.Name] {
				findings = append(findings, finding{
					pos:  node.Pos(),
					rule: "identity-mutation-holder",
					message: "features read accounts through identity.Reader (identity.NewReader); " +
						"read access never authorizes identity provider mutations",
				})
			}
		}
		return true
	})
	return findings
}
