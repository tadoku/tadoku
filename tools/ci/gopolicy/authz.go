package main

import (
	"go/ast"
	"path"
	"strconv"
	"strings"
)

const featureIdentity = "github.com/tadoku/tadoku/services/tadoku-api/features/identity"

var identityReadOnlyNames = map[string]bool{
	"Reader":       true,
	"ReadService":  true,
	"Account":      true,
	"AccountPage":  true,
	"ListAccounts": true,
	"Email":        true,
	"DisplayName":  true,
}

func analyzeAuthz(rel string, file *ast.File) []finding {
	if strings.HasSuffix(rel, "_test.go") {
		return nil
	}
	dir := path.Dir(rel)
	checksSubjects := dir == "services/tadoku-api/features/authz" || dir == "services/tadoku-api/internal/permissions"
	identityNames := map[string]bool{}
	var findings []finding
	holdsIdentity := strings.HasPrefix(rel, "services/tadoku-api/features/") ||
		strings.HasPrefix(rel, "services/tadoku-api/infra/")
	if holdsIdentity && dir != "services/tadoku-api/features/identity" {
		for _, spec := range file.Imports {
			if importPath, _ := strconv.Unquote(spec.Path.Value); importPath == featureIdentity {
				name := path.Base(importPath)
				if spec.Name != nil {
					name = spec.Name.Name
				}
				identityNames[name] = true
				if name == "." {
					findings = append(findings, finding{
						pos:     spec.Pos(),
						rule:    "identity-mutation-holder",
						message: "import features/identity by name so its read-only handles stay checkable",
					})
				}
			}
		}
	}

	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.SelectorExpr:
			if !checksSubjects && (node.Sel.Name == "AllowedFor" || node.Sel.Name == "AllowedForEach") {
				findings = append(findings, finding{
					pos:  node.Pos(),
					rule: "subject-check-outside-authz",
					message: "AllowedFor and AllowedForEach read no request identity and never authorize the actor; " +
						"read roles through features/authz and authorize the actor with Checker.Require or Allowed",
				})
			}
			ident, ok := node.X.(*ast.Ident)
			if ok && identityNames[ident.Name] && !identityReadOnlyNames[node.Sel.Name] {
				findings = append(findings, finding{
					pos:  node.Pos(),
					rule: "identity-mutation-holder",
					message: "features and infra use only identity's read-only handles and values " +
						"(identity.Reader, identity.ReadService from identity.NewReader, Account, Email, ...); " +
						"read access never authorizes identity provider mutations",
				})
			}
		}
		return true
	})
	return findings
}
