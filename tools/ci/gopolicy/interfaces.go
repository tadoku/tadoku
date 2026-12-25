package main

import (
	"go/ast"
	"path"
)

const sealedUnion = "sealed union"

var approvedInterfaces = map[string]string{
	"domain/jobs.Job":                            sealedUnion,
	"features/contests.listVisibility":           sealedUnion,
	"features/email.Delivery":                    sealedUnion,
	"features/email.Sender":                      "infra/smtp in production, recorded deliveries in E2E tests",
	"features/identity.Session":                  sealedUnion,
	"features/logs.Viewer":                       sealedUnion,
	"features/oauth.AppStatus":                   sealedUnion,
	"features/profile.FoundUser":                 sealedUnion,
	"features/scoring.ContestDraftConfiguration": sealedUnion,
	"features/scoring.Scope":                     sealedUnion,
	"features/scoring.Status":                    sealedUnion,
}

// interfaceRules rejects Tadoku API interfaces outside internal/ and infra/ that are not approved by name: such an
// interface usually hides one concrete collaborator or exists for a test double.
func interfaceRules(s *source) {
	if s.in("internal/", "infra/", "e2e/") {
		return
	}
	for _, decl := range s.file.Decls {
		general, ok := decl.(*ast.GenDecl)
		if !ok {
			continue
		}
		for _, spec := range general.Specs {
			spec, ok := spec.(*ast.TypeSpec)
			if !ok {
				continue
			}
			key := path.Dir(s.rel) + "." + spec.Name.Name
			if iface, ok := spec.Type.(*ast.InterfaceType); ok && len(iface.Methods.List) > 0 &&
				approvedInterfaces[key] == "" {
				s.report(spec.Pos(), "single-implementation", key+" is not an approved interface; pass the concrete "+
					"type through constructors. Interfaces are for a sealed union, a provider or layer boundary with "+
					"several implementations or an internal/ port, never for test doubles; approve one of those in "+
					"tools/ci/gopolicy/interfaces.go")
			}
		}
	}
	inline := func(list *ast.FieldList) {
		if list == nil {
			return
		}
		for _, field := range list.List {
			if iface, ok := field.Type.(*ast.InterfaceType); ok && len(iface.Methods.List) > 0 {
				s.report(iface.Pos(), "single-implementation", "declare a named interface for a provider or layer "+
					"boundary with several implementations, or take the concrete type; inline interfaces hide "+
					"single collaborators")
			}
		}
	}
	ast.Inspect(s.file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.FuncType:
			inline(node.Params)
			inline(node.Results)
		case *ast.StructType:
			inline(node.Fields)
		}
		return true
	})
}
