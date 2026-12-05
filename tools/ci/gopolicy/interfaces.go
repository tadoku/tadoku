package main

import (
	"fmt"
	"go/ast"
	"go/token"
	"go/types"
	"path"
	"sort"
	"strconv"
	"strings"
)

var approvedInterfaces = map[string]string{
	"features/email.Sender": "provider boundary: infra/smtp delivers in production, E2E tests record deliveries",
}

type declaredInterface struct {
	location string
	checked  bool
	methods  []string
	embeds   []string
}

// interfaceIndex finds Tadoku API interfaces outside internal/ and infra/ that fewer than two handwritten,
// non-test types implement; such an interface only hides a concrete collaborator or exists for a test double.
// Implementations are matched by method name and by package-qualified parameter and result types.
type interfaceIndex struct {
	interfaces map[string]declaredInterface
	methods    map[string]map[string]bool
	inline     []string
}

func newInterfaceIndex() *interfaceIndex {
	return &interfaceIndex{interfaces: map[string]declaredInterface{}, methods: map[string]map[string]bool{}}
}

func (x *interfaceIndex) add(rel string, fset *token.FileSet, file *ast.File) {
	dir := path.Dir(strings.TrimPrefix(rel, apiPath))
	if !strings.HasPrefix(rel, apiPath) || strings.HasSuffix(rel, "_test.go") ||
		strings.HasPrefix(dir, "internal/test") || strings.HasPrefix(dir, "e2e") {
		return
	}
	imports := map[string]string{}
	for _, spec := range file.Imports {
		importPath, _ := strconv.Unquote(spec.Path.Value)
		name := path.Base(importPath)
		if spec.Name != nil {
			name = spec.Name.Name
		}
		imports[name] = importPath
	}
	checked := !strings.HasPrefix(dir, "internal/") && !strings.HasPrefix(dir, "infra/")
	for _, decl := range file.Decls {
		switch decl := decl.(type) {
		case *ast.GenDecl:
			for _, spec := range decl.Specs {
				spec, ok := spec.(*ast.TypeSpec)
				if !ok {
					continue
				}
				iface, ok := spec.Type.(*ast.InterfaceType)
				if !ok {
					continue
				}
				declared := declaredInterface{
					location: fmt.Sprintf("%s:%d", rel, fset.Position(spec.Pos()).Line),
					checked:  checked,
				}
				for _, field := range iface.Methods.List {
					if len(field.Names) > 0 {
						method := signature(field.Names[0].Name, field.Type, dir, imports)
						declared.methods = append(declared.methods, method)
						continue
					}
					declared.embeds = append(declared.embeds, embedded(dir, imports, field.Type))
				}
				x.interfaces[dir+"."+spec.Name.Name] = declared
			}
		case *ast.FuncDecl:
			if decl.Recv == nil || len(decl.Recv.List) == 0 {
				continue
			}
			receiver := decl.Recv.List[0].Type
			if star, ok := receiver.(*ast.StarExpr); ok {
				receiver = star.X
			}
			if generic, ok := receiver.(*ast.IndexExpr); ok {
				receiver = generic.X
			}
			if generic, ok := receiver.(*ast.IndexListExpr); ok {
				receiver = generic.X
			}
			name, ok := receiver.(*ast.Ident)
			if !ok {
				continue
			}
			key := dir + "." + name.Name
			if x.methods[key] == nil {
				x.methods[key] = map[string]bool{}
			}
			x.methods[key][signature(decl.Name.Name, decl.Type, dir, imports)] = true
		}
	}
	inline := func(list *ast.FieldList) {
		for _, field := range fieldsOf(list) {
			if iface, ok := field.Type.(*ast.InterfaceType); ok && checked && len(iface.Methods.List) > 0 {
				x.inline = append(x.inline, fmt.Sprintf("%s:%d", rel, fset.Position(iface.Pos()).Line))
			}
		}
	}
	ast.Inspect(file, func(node ast.Node) bool {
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

// signature identifies a method by name and its parameter and result types, each named by its package directory;
// an unexported method name is also qualified by its package, as Go does.
func signature(name string, expr ast.Expr, dir string, imports map[string]string) string {
	var typeString func(ast.Expr) string
	typeString = func(expr ast.Expr) string {
		return renderType(expr, dir, imports, typeString)
	}
	if !ast.IsExported(name) {
		name = dir + "." + name
	}
	return name + typeString(expr)
}

func renderType(expr ast.Expr, dir string, imports map[string]string, typeString func(ast.Expr) string) string {
	switch expr := expr.(type) {
	case nil:
		return ""
	case *ast.Ident:
		if types.Universe.Lookup(expr.Name) != nil {
			return expr.Name
		}
		return dir + "." + expr.Name
	case *ast.SelectorExpr:
		if pkg, ok := expr.X.(*ast.Ident); ok {
			return strings.TrimPrefix(imports[pkg.Name], apiImport) + "." + expr.Sel.Name
		}
		return expr.Sel.Name
	case *ast.StarExpr:
		return "*" + typeString(expr.X)
	case *ast.ArrayType:
		return "[]" + typeString(expr.Elt)
	case *ast.Ellipsis:
		return "..." + typeString(expr.Elt)
	case *ast.MapType:
		return "map[" + typeString(expr.Key) + "]" + typeString(expr.Value)
	case *ast.ChanType:
		return "chan " + typeString(expr.Value)
	case *ast.IndexExpr:
		return typeString(expr.X) + "[" + typeString(expr.Index) + "]"
	case *ast.FuncType:
		fields := func(list *ast.FieldList) string {
			var types []string
			if list != nil {
				for _, field := range list.List {
					for range max(len(field.Names), 1) {
						types = append(types, typeString(field.Type))
					}
				}
			}
			return "(" + strings.Join(types, ",") + ")"
		}
		return "func" + fields(expr.Params) + fields(expr.Results)
	}
	return fmt.Sprintf("%T", expr)
}

// embedded resolves an embedded interface to its index key; one outside the module resolves to "".
func embedded(dir string, imports map[string]string, expr ast.Expr) string {
	switch expr := expr.(type) {
	case *ast.Ident:
		return dir + "." + expr.Name
	case *ast.SelectorExpr:
		if pkg, ok := expr.X.(*ast.Ident); ok && strings.HasPrefix(imports[pkg.Name], apiImport) {
			return strings.TrimPrefix(imports[pkg.Name], apiImport) + "." + expr.Sel.Name
		}
	}
	return ""
}

// methodSet expands embedded interfaces; ok is false when an embedded interface is outside the index.
func (x *interfaceIndex) methodSet(key string, seen map[string]bool) ([]string, bool) {
	declared, ok := x.interfaces[key]
	if !ok || seen[key] {
		return nil, ok
	}
	seen[key] = true
	methods := declared.methods
	for _, embed := range declared.embeds {
		inherited, ok := x.methodSet(embed, seen)
		if !ok {
			return nil, false
		}
		methods = append(methods, inherited...)
	}
	return methods, true
}

func (x *interfaceIndex) report(report func(location, rule, message string)) {
	for _, location := range x.inline {
		report(location, "single-implementation", "declare a named interface for a provider or layer boundary "+
			"with several implementations, or take the concrete type; inline interfaces hide single collaborators")
	}
	keys := make([]string, 0, len(x.interfaces))
	for key, declared := range x.interfaces {
		if _, approved := approvedInterfaces[key]; declared.checked && !approved {
			keys = append(keys, key)
		}
	}
	sort.Strings(keys)
	for _, key := range keys {
		methods, ok := x.methodSet(key, map[string]bool{})
		if !ok {
			report(x.interfaces[key].location, "single-implementation", key+" embeds an interface or type set "+
				"outside the module, so its implementations cannot be counted; declare its methods or approve it in "+
				"tools/ci/gopolicy/interfaces.go")
			continue
		}
		if len(methods) == 0 {
			continue
		}
		var implementations []string
		for typeName, typeMethods := range x.methods {
			if implements(typeMethods, methods) {
				implementations = append(implementations, typeName)
			}
		}
		if len(implementations) < 2 {
			sort.Strings(implementations)
			report(x.interfaces[key].location, "single-implementation", fmt.Sprintf(
				"%s has %d non-test implementation(s) %v; pass the concrete type through constructors. "+
					"Interfaces are for a provider or layer boundary with several implementations or an internal/ "+
					"port, never for test doubles; approve a provider boundary in tools/ci/gopolicy/interfaces.go",
				key, len(implementations), implementations))
		}
	}
}

func implements(methods map[string]bool, required []string) bool {
	for _, method := range required {
		if !methods[method] {
			return false
		}
	}
	return true
}

func fieldsOf(list *ast.FieldList) []*ast.Field {
	if list == nil {
		return nil
	}
	return list.List
}
