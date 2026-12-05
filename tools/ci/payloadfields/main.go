package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
)

type field struct {
	jobType, owner, name, position string
}

func main() {
	if len(os.Args) != 2 {
		fmt.Fprintln(os.Stderr, "usage: payloadfields <package directory>")
		os.Exit(2)
	}
	fields, err := omittedFields(os.Args[1])
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
	for _, f := range fields {
		fmt.Printf("%s\t%s\t%s\t%s\n", f.jobType, f.owner, f.name, f.position)
	}
}

// omittedFields lists the JSON fields that the struct types of the Go package in dir omit when empty (omitempty or
// omitzero), each with the job type its struct's one-statement Type method returns, or "-" when it has none. Fields
// of nested anonymous structs count as their named struct's. tools/ci/check_pr_diff.sh compares the base and head.
func omittedFields(dir string) ([]field, error) {
	paths, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil {
		return nil, err
	}
	fset := token.NewFileSet()
	var files []*ast.File
	for _, path := range paths {
		if strings.HasSuffix(path, "_test.go") {
			continue
		}
		file, err := parser.ParseFile(fset, path, nil, parser.SkipObjectResolution)
		if err != nil {
			return nil, err
		}
		files = append(files, file)
	}

	constants := map[string]string{}
	returned := map[string]ast.Expr{}
	var fields []field
	for _, file := range files {
		for _, decl := range file.Decls {
			switch decl := decl.(type) {
			case *ast.FuncDecl:
				if result := typeResult(decl); result != nil {
					returned[receiver(decl.Recv.List[0].Type)] = result
				}
			case *ast.GenDecl:
				for _, spec := range decl.Specs {
					switch spec := spec.(type) {
					case *ast.ValueSpec:
						for i, name := range spec.Names {
							if i < len(spec.Values) {
								if value, ok := stringLiteral(spec.Values[i]); ok && decl.Tok == token.CONST {
									constants[name.Name] = value
								}
							}
						}
					case *ast.TypeSpec:
						if _, ok := spec.Type.(*ast.StructType); ok {
							fields = append(fields, structFields(fset, spec)...)
						}
					}
				}
			}
		}
	}

	for i, f := range fields {
		fields[i].jobType = "-"
		switch result := returned[f.owner].(type) {
		case *ast.Ident:
			if value, ok := constants[result.Name]; ok {
				fields[i].jobType = value
			}
		case *ast.BasicLit:
			if value, ok := stringLiteral(result); ok {
				fields[i].jobType = value
			}
		}
	}
	slices.SortFunc(fields, func(a, b field) int { return strings.Compare(a.position, b.position) })
	return fields, nil
}

// typeResult returns the expression a method `Type() ... { return <expr> }` with one receiver returns.
func typeResult(decl *ast.FuncDecl) ast.Expr {
	if decl.Name.Name != "Type" || decl.Recv == nil || len(decl.Recv.List) != 1 || decl.Body == nil ||
		len(decl.Body.List) != 1 {
		return nil
	}
	statement, ok := decl.Body.List[0].(*ast.ReturnStmt)
	if !ok || len(statement.Results) != 1 {
		return nil
	}
	return statement.Results[0]
}

func receiver(expr ast.Expr) string {
	switch expr := expr.(type) {
	case *ast.StarExpr:
		return receiver(expr.X)
	case *ast.IndexExpr:
		return receiver(expr.X)
	case *ast.IndexListExpr:
		return receiver(expr.X)
	case *ast.Ident:
		return expr.Name
	}
	return ""
}

func stringLiteral(expr ast.Expr) (string, bool) {
	literal, ok := expr.(*ast.BasicLit)
	if !ok || literal.Kind != token.STRING {
		return "", false
	}
	value, err := strconv.Unquote(literal.Value)
	return value, err == nil
}

func structFields(fset *token.FileSet, spec *ast.TypeSpec) []field {
	var fields []field
	ast.Inspect(spec.Type, func(node ast.Node) bool {
		f, ok := node.(*ast.Field)
		if !ok || f.Tag == nil {
			return true
		}
		tag, err := strconv.Unquote(f.Tag.Value)
		if err != nil {
			return true
		}
		name, options, _ := strings.Cut(reflect.StructTag(tag).Get("json"), ",")
		if !slices.ContainsFunc(strings.Split(options, ","), func(option string) bool {
			return option == "omitempty" || option == "omitzero"
		}) {
			return true
		}
		if name == "" && len(f.Names) > 0 {
			name = f.Names[0].Name
		}
		fields = append(fields, field{owner: spec.Name.Name, name: name, position: fset.Position(f.Pos()).String()})
		return true
	})
	return fields
}
