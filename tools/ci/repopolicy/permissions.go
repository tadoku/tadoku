package main

import (
	"bytes"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

const (
	modulePrefix        = "github.com/tadoku/tadoku/"
	permissionsImport   = modulePrefix + "services/tadoku-api/internal/permissions"
	featuresDir         = "services/tadoku-api/features/"
	permissionModelPath = "services/tadoku-api/app/permissionmodel/permissionmodel.go"
)

// parsePermissionFiles parses the permission model and every non-test Tadoku API file that mentions MustDefine,
// keyed by repository-relative path.
func parsePermissionFiles(root string, fset *token.FileSet) (map[string]*ast.File, error) {
	files := map[string]*ast.File{}
	err := filepath.WalkDir(
		filepath.Join(root, "services/tadoku-api"),
		func(filePath string, entry fs.DirEntry, walkErr error) error {
			if walkErr != nil || entry.IsDir() || !strings.HasSuffix(filePath, ".go") ||
				strings.HasSuffix(filePath, "_test.go") {
				return walkErr
			}
			rel, err := filepath.Rel(root, filePath)
			if err != nil {
				return err
			}
			rel = filepath.ToSlash(rel)
			source, err := os.ReadFile(filePath)
			if err != nil {
				return err
			}
			if rel != permissionModelPath && !bytes.Contains(source, []byte("MustDefine")) {
				return nil
			}
			file, err := parser.ParseFile(fset, filePath, source, 0)
			if err != nil {
				return err
			}
			files[rel] = file
			return nil
		},
	)
	if err != nil {
		return nil, err
	}
	if files[permissionModelPath] == nil {
		return nil, fmt.Errorf("expected the permission model at %s", permissionModelPath)
	}
	return files, nil
}

// analyzePermissionNamespaces reports a permissions.MustDefine call that is not a package-level variable in its
// feature's features/<feature>/<feature>_permissions.go, and a feature namespace the permission model's NewModel call
// does not include.
func analyzePermissionNamespaces(files map[string]*ast.File) []finding {
	registered := map[string]bool{}
	model := files[permissionModelPath]
	ast.Inspect(model, func(node ast.Node) bool {
		call, ok := node.(*ast.CallExpr)
		if !ok || !isPackageCall(model, call, permissionsImport, "NewModel") {
			return true
		}
		for _, arg := range call.Args {
			if selector, ok := arg.(*ast.SelectorExpr); ok {
				if x, ok := selector.X.(*ast.Ident); ok {
					registered[importPathOf(model, x.Name)+"."+selector.Sel.Name] = true
				}
			}
		}
		return true
	})

	names := make([]string, 0, len(files))
	for name := range files {
		names = append(names, name)
	}
	sort.Strings(names)

	var findings []finding
	for _, name := range names {
		file := files[name]
		dir := path.Dir(name)
		ownFile := strings.HasPrefix(dir, featuresDir) &&
			!strings.Contains(strings.TrimPrefix(dir, featuresDir), "/") &&
			path.Base(name) == path.Base(dir)+"_permissions.go"

		declared := map[*ast.CallExpr]bool{}
		for _, decl := range file.Decls {
			gen, ok := decl.(*ast.GenDecl)
			if !ok || gen.Tok != token.VAR || !ownFile {
				continue
			}
			for _, spec := range gen.Specs {
				value := spec.(*ast.ValueSpec)
				for i, expr := range value.Values {
					call, ok := expr.(*ast.CallExpr)
					if !ok || i >= len(value.Names) || !isPackageCall(file, call, permissionsImport, "MustDefine") {
						continue
					}
					declared[call] = true
					namespace := modulePrefix + dir + "." + value.Names[i].Name
					if !registered[namespace] {
						findings = append(findings, finding{
							pos:  call.Pos(),
							rule: "permission-namespace-unregistered",
							message: fmt.Sprintf(
								"pass %s.%s to permissions.NewModel in %s so every composition root checks it",
								path.Base(dir),
								value.Names[i].Name,
								permissionModelPath,
							),
						})
					}
				}
			}
		}

		ast.Inspect(file, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if ok && !declared[call] && isPackageCall(file, call, permissionsImport, "MustDefine") {
				findings = append(findings, finding{
					pos:  call.Pos(),
					rule: "permission-namespace-location",
					message: "define a permission namespace as a package-level variable in " +
						"features/<feature>/<feature>_permissions.go of the feature that owns its objects",
				})
			}
			return true
		})
	}
	return findings
}

func isPackageCall(file *ast.File, call *ast.CallExpr, importPath, name string) bool {
	selector, ok := call.Fun.(*ast.SelectorExpr)
	if !ok || selector.Sel.Name != name {
		return false
	}
	x, ok := selector.X.(*ast.Ident)
	return ok && importPathOf(file, x.Name) == importPath
}

func importPathOf(file *ast.File, localName string) string {
	for _, spec := range file.Imports {
		importPath, err := strconv.Unquote(spec.Path.Value)
		if err != nil {
			continue
		}
		name := path.Base(importPath)
		if spec.Name != nil {
			name = spec.Name.Name
		}
		if name == localName {
			return importPath
		}
	}
	return ""
}
