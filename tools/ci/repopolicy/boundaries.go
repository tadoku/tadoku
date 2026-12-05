package main

import (
	"go/ast"
	"go/token"
	"path"
	"slices"
	"strconv"
	"strings"
)

const apiImport = "github.com/tadoku/tadoku/services/tadoku-api/"

var authorizationImports = []string{
	apiImport + "features/authz",
	apiImport + "features/identity",
	apiImport + "internal/permissions",
}

type sourceFile struct {
	name string
	file *ast.File
}

func (f sourceFile) store() bool {
	return strings.HasSuffix(f.name, "_cache.go") || strings.HasSuffix(f.name, "_store.go")
}

func (f sourceFile) repository() bool { return strings.HasSuffix(f.name, "_repository.go") }

// analyzeBoundaries receives every parsed file of one package. It keeps authorization facts out of stores, keeps
// repositories and stores from calling each other, and keeps the pool and generated types inside repositories.
func analyzeBoundaries(files ...sourceFile) []finding {
	var findings []finding
	report := func(pos token.Pos, rule, message string) {
		findings = append(findings, finding{pos: pos, rule: rule, message: message})
	}
	repositoryNames, storeNames := map[string]bool{}, map[string]bool{}
	poolFields := map[string]bool{}
	hasRepository := false
	for _, f := range files {
		for _, decl := range f.file.Decls {
			for _, name := range declaredNames(decl) {
				switch {
				case f.repository():
					repositoryNames[name] = true
				case f.store():
					storeNames[name] = true
				}
			}
		}
		hasRepository = hasRepository || f.repository()
		pgxpool := importNames(f.file, "github.com/jackc/pgx/v5/pgxpool")
		ast.Inspect(f.file, func(node ast.Node) bool {
			if field, ok := node.(*ast.Field); ok && isPoolType(field.Type, pgxpool) {
				for _, name := range field.Names {
					poolFields[name.Name] = true
				}
			}
			return true
		})
	}

	for _, f := range files {
		sqlc := map[string]bool{}
		for _, spec := range f.file.Imports {
			importPath, _ := strconv.Unquote(spec.Path.Value)
			for _, denied := range authorizationImports {
				if f.store() && hasPathPrefix(importPath, denied) {
					report(spec.Pos(), "store-authorization-import",
						"caches and stores never hold facts about users or authorization; read them from the "+
							"owning feature for each request and never use them to authorize the actor")
				}
			}
			if strings.HasPrefix(importPath, sqlcImportPrefix) {
				local := path.Base(importPath)
				if spec.Name != nil {
					local = spec.Name.Name
				}
				sqlc[local] = true
			}
		}

		other := map[string]bool{}
		switch {
		case f.repository():
			other = storeNames
		case f.store():
			other = repositoryNames
		}
		selected := map[*ast.Ident]bool{}
		executorArgs := map[ast.Node]bool{}
		ast.Inspect(f.file, func(node ast.Node) bool {
			switch node := node.(type) {
			case *ast.SelectorExpr:
				selected[node.Sel] = true
				if hasRepository && poolFields[node.Sel.Name] && !executorArgs[node] {
					report(node.Pos(), "repository-pool",
						"use the pool only as postgres.Executor(ctx, pool), once per operation, so every statement "+
							"joins the application's transaction")
				}
			case *ast.CallExpr:
				if selector, ok := node.Fun.(*ast.SelectorExpr); ok && selector.Sel.Name == "Executor" {
					for _, arg := range node.Args {
						executorArgs[arg] = true
					}
				}
			case *ast.Ident:
				if other[node.Name] && !(repositoryNames[node.Name] && storeNames[node.Name]) && !selected[node] {
					report(node.Pos(), "repository-store-call",
						"a repository and a cache or store never call each other; the feature service composes them "+
							"and the composition root constructs both")
				}
			}
			return true
		})

		if hasRepository {
			handles := map[string]map[string]bool{
				"github.com/jackc/pgx/v5":         {"Tx": true, "Conn": true},
				"github.com/jackc/pgx/v5/pgxpool": {"Conn": true},
				apiImport + "infra/postgres":      {"DBTX": true},
				"github.com/jackc/pgx/v5/pgconn":  {"PgConn": true},
			}
			names := map[string]map[string]bool{}
			for importPath, types := range handles {
				for name := range importNames(f.file, importPath) {
					names[name] = types
				}
			}
			pgxpool := importNames(f.file, "github.com/jackc/pgx/v5/pgxpool")
			ast.Inspect(f.file, func(node ast.Node) bool {
				structType, ok := node.(*ast.StructType)
				if !ok {
					return true
				}
				for _, field := range structType.Fields.List {
					embeddedPool := len(field.Names) == 0 && isPoolType(field.Type, pgxpool)
					if embeddedPool || refersTo(field.Type, sqlc) || holdsHandle(field.Type, names) {
						report(field.Pos(), "repository-pool", "hold only the *pgxpool.Pool, as a named field, and "+
							"take generated queries and executors from postgres.Executor(ctx, pool) in each operation")
					}
				}
				return true
			})
			for _, decl := range f.file.Decls {
				fn, ok := decl.(*ast.FuncDecl)
				if !ok || strings.HasPrefix(fn.Name.Name, "New") {
					continue
				}
				for _, param := range fn.Type.Params.List {
					if isPoolType(param.Type, pgxpool) {
						report(param.Pos(), "repository-pool", "only constructors take the pool; "+
							"operations use the repository's pool through postgres.Executor(ctx, pool)")
					}
				}
			}
		}
		if !hasRepository {
			continue
		}
		generated := importNames(f.file, "github.com/jackc/pgx/v5/pgtype")
		for name := range sqlc {
			generated[name] = true
		}
		const signature = " exposes generated sqlc or pgtype types; repository methods and exported " +
			"declarations take and return feature domain types and map rows internally"
		for _, decl := range f.file.Decls {
			switch decl := decl.(type) {
			case *ast.FuncDecl:
				if !f.repository() && !repositoryNames[receiverName(decl)] {
					continue
				}
				exposes := mentions(decl.Type, generated)
				if decl.Name.IsExported() {
					exposes = refersTo(decl.Type, generated)
				}
				if (decl.Recv != nil || decl.Name.IsExported()) && exposes {
					report(decl.Pos(), "repository-signature", decl.Name.Name+signature)
				}
			case *ast.GenDecl:
				for _, spec := range decl.Specs {
					spec, ok := spec.(*ast.TypeSpec)
					if ok && f.repository() && spec.Name.IsExported() && refersTo(spec.Type, generated) {
						report(spec.Pos(), "repository-signature", spec.Name.Name+signature)
					}
				}
			}
		}
	}
	return findings
}

// receiverName returns the type name of a method's receiver, or "" for a function.
func receiverName(fn *ast.FuncDecl) string {
	if fn.Recv == nil || len(fn.Recv.List) == 0 {
		return ""
	}
	expr := fn.Recv.List[0].Type
	if star, ok := expr.(*ast.StarExpr); ok {
		expr = star.X
	}
	switch generic := expr.(type) {
	case *ast.IndexExpr:
		expr = generic.X
	case *ast.IndexListExpr:
		expr = generic.X
	}
	ident, _ := expr.(*ast.Ident)
	if ident == nil {
		return ""
	}
	return ident.Name
}

// declaredNames lists a declaration's package-level type and function names; methods are reached through types.
func declaredNames(decl ast.Decl) []string {
	var names []string
	switch decl := decl.(type) {
	case *ast.FuncDecl:
		if decl.Recv == nil {
			names = append(names, decl.Name.Name)
		}
	case *ast.GenDecl:
		for _, spec := range decl.Specs {
			if spec, ok := spec.(*ast.TypeSpec); ok {
				names = append(names, spec.Name.Name)
			}
		}
	}
	return names
}

func importNames(file *ast.File, importPath string) map[string]bool {
	names := map[string]bool{}
	for _, spec := range file.Imports {
		if got, _ := strconv.Unquote(spec.Path.Value); got == importPath {
			name := path.Base(importPath)
			if strings.HasPrefix(name, "v") && strings.Trim(name[1:], "0123456789") == "" {
				name = path.Base(path.Dir(importPath))
			}
			if spec.Name != nil {
				name = spec.Name.Name
			}
			names[name] = true
		}
	}
	return names
}

func isPoolType(expr ast.Expr, pgxpool map[string]bool) bool {
	if star, ok := expr.(*ast.StarExpr); ok {
		expr = star.X
	}
	selector, ok := expr.(*ast.SelectorExpr)
	return ok && selector.Sel.Name == "Pool" && isPackage(selector.X, pgxpool)
}

// mentions reports a reference to one of the packages other than a generated *Queries handle, which unexported
// repository helpers may return.
func mentions(node ast.Node, packages map[string]bool) bool {
	return refersTo(node, packages, "Queries")
}

func refersTo(node ast.Node, packages map[string]bool, except ...string) bool {
	found := false
	ast.Inspect(node, func(node ast.Node) bool {
		if selector, ok := node.(*ast.SelectorExpr); ok && isPackage(selector.X, packages) &&
			!slices.Contains(except, selector.Sel.Name) {
			found = true
		}
		return !found
	})
	return found
}

func holdsHandle(expr ast.Expr, names map[string]map[string]bool) bool {
	if star, ok := expr.(*ast.StarExpr); ok {
		expr = star.X
	}
	selector, ok := expr.(*ast.SelectorExpr)
	if !ok {
		return false
	}
	pkg, ok := selector.X.(*ast.Ident)
	return ok && names[pkg.Name][selector.Sel.Name]
}
