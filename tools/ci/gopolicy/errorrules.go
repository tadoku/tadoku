package main

import (
	"go/ast"
	"go/token"
	"path"
	"strings"
)

func errorf(s *source, call *ast.CallExpr) {
	if len(call.Args) == 0 {
		return
	}
	format, ok := stringLiteral(call.Args[0])
	if !ok {
		return
	}
	if categoryText.MatchString(format) {
		s.report(call.Pos(), "error-wrapping", "the errx kind carries the category; do not spell it in the message")
		return
	}
	verbs := formatVerb.FindAllString(format, -1)
	args := call.Args[1:]
	for _, verb := range verbs {
		if verb == "%%" {
			continue
		}
		if len(args) == 0 {
			return
		}
		arg := args[0]
		args = args[1:]
		name := strings.ToLower(lastName(arg))
		errorName := name == "err" || strings.HasSuffix(name, "err") || strings.HasSuffix(name, "error")
		if (verb == "%v" || verb == "%s") && errorName {
			s.report(arg.Pos(), "error-wrapping", "wrap errors with %w so errors.Is and errx.KindOf see the cause")
		}
	}
}

func declarationRules(s *source) {
	featureFile := s.in("features/") && !s.in("features/authz/tokens/domain.go")
	domainFile := path.Base(s.rel) == "domain.go"
	errorBlocks := 0
	for _, decl := range s.file.Decls {
		switch decl := decl.(type) {
		case *ast.GenDecl:
			if decl.Tok != token.VAR {
				continue
			}
			hasErrors := false
			for _, spec := range decl.Specs {
				for _, value := range spec.(*ast.ValueSpec).Values {
					call, ok := value.(*ast.CallExpr)
					if !ok {
						continue
					}
					if s.is(call.Fun, apiModule+"internal/errx", "NewInvalidInputError") {
						s.report(
							value.Pos(),
							"validation-error",
							"return errx.NewInvalidInputError at the failing branch instead of a sentinel",
						)
					}
					if s.is(call.Fun, "errors", "New") || s.is(call.Fun, apiModule+"internal/errx") {
						hasErrors = true
					}
				}
			}
			if hasErrors && featureFile {
				if !domainFile {
					s.report(decl.Pos(), "feature-errors", "declare the feature's domain errors in domain.go")
				} else if errorBlocks++; errorBlocks == 2 {
					s.report(
						decl.Pos(),
						"feature-errors",
						"declare the feature's domain errors together in one var block",
					)
				}
			}
		case *ast.FuncDecl:
			name := decl.Name.Name
			if decl.Recv != nil && name == "Error" && s.in("app/", "features/", "transport/") &&
				s.rel != "app/worker/dispatch.go" && s.rel != "features/identity/identity_values.go" {
				s.report(decl.Pos(), "validation-error", "use errx constructors instead of new error types")
			}
			if !s.in("app/", "features/") {
				continue
			}
			switch {
			case vagueValidation.MatchString(name):
				s.report(decl.Pos(), "validation-naming", "name checks Validate* and canonicalization Normalize*")
			case validateName.MatchString(name):
				results := decl.Type.Results
				if results == nil ||
					len(results.List) != 1 ||
					len(results.List[0].Names) > 1 ||
					!isIdent(results.List[0].Type, "error") {
					s.report(
						decl.Pos(),
						"validation-naming",
						"Validate* returns only an error; canonicalize in Normalize*",
					)
				}
			}
		}
	}
	if s.in("internal/testpostgres/", "internal/testvalkey/") {
		testHelperSignatures(s)
	}
}
