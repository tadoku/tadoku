package main

import (
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"io"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"sort"
	"strconv"
	"strings"
)

const (
	sqlcImportPrefix     = "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/"
	infraImportPrefix    = "github.com/tadoku/tadoku/services/tadoku-api/infra/"
	postgresImportPrefix = infraImportPrefix + "postgres"
	valkeyImportPrefix   = "github.com/valkey-io/"
	convention           = `see docs/docs/tadoku-api/conventions.md "Repositories and stores"`
)

var (
	providerImportPrefixes = []string{
		valkeyImportPrefix,
		"github.com/ory/",
		"go.flipt.io/",
		"github.com/tadoku/tadoku/services/common/client/s2s",
	}
	executorMethods = map[string]bool{
		"CopyFrom":  true,
		"Exec":      true,
		"Query":     true,
		"QueryRow":  true,
		"SendBatch": true,
	}
	transactionCalls = map[string]bool{
		"Begin":            true,
		"BeginFunc":        true,
		"BeginTx":          true,
		"BeginTxFunc":      true,
		"Commit":           true,
		"Rollback":         true,
		"RunInTransaction": true,
	}
)

type finding struct {
	pos     token.Pos
	rule    string
	message string
}

func main() {
	if err := check(os.Getenv("BUILD_WORKSPACE_DIRECTORY"), os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func check(root string, out io.Writer) error {
	if root == "" {
		return fmt.Errorf("run with bazel run //tools/ci/repopolicy")
	}

	fset := token.NewFileSet()
	packages := map[string][]*ast.File{}
	boundaries := map[string][]sourceFile{}
	var findings []finding
	var files, repositories int
	err := filepath.WalkDir(filepath.Join(root, "services/tadoku-api"), func(filePath string, entry fs.DirEntry, walkErr error) error {
		if walkErr != nil {
			return walkErr
		}
		rel, err := filepath.Rel(root, filePath)
		if err != nil {
			return err
		}
		rel = filepath.ToSlash(rel)
		repository := strings.HasSuffix(rel, "_repository.go")
		feature := strings.HasPrefix(rel, "services/tadoku-api/features/") &&
			strings.HasSuffix(rel, ".go") &&
			!strings.HasSuffix(rel, "_test.go")
		if entry.IsDir() || !(repository || feature) {
			return nil
		}

		file, err := parser.ParseFile(fset, filePath, nil, parser.ParseComments)
		if err != nil {
			return err
		}
		if ast.IsGenerated(file) {
			return nil
		}

		findings = append(findings, analyzeImports(path.Base(rel), file)...)
		boundaries[path.Dir(rel)] = append(boundaries[path.Dir(rel)], sourceFile{name: path.Base(rel), file: file})
		if repository {
			packages[path.Dir(rel)] = append(packages[path.Dir(rel)], file)
			repositories++
		}
		files++
		return nil
	})
	if err != nil {
		return err
	}

	for _, packageFiles := range packages {
		findings = append(findings, analyze(packageFiles...)...)
	}
	for _, packageFiles := range boundaries {
		findings = append(findings, analyzeBoundaries(packageFiles...)...)
	}
	permissionFiles, err := parsePermissionFiles(root, fset)
	if err != nil {
		return err
	}
	findings = append(findings, analyzePermissionNamespaces(permissionFiles)...)
	sort.Slice(findings, func(i, j int) bool { return findings[i].pos < findings[j].pos })
	for _, f := range findings {
		position := fset.Position(f.pos)
		rel, err := filepath.Rel(root, position.Filename)
		if err != nil {
			return err
		}
		fmt.Fprintf(out, "%s:%d: %s: %s\n", filepath.ToSlash(rel), position.Line, f.rule, f.message)
	}
	violations := len(findings)

	if repositories == 0 {
		return fmt.Errorf("expected Tadoku API repository files under %s", root)
	}
	fmt.Fprintf(
		out,
		"Repopolicy checked %d files (%d repository files); %d violations\n",
		files,
		repositories,
		violations,
	)
	if violations != 0 {
		return fmt.Errorf("Tadoku API repository policy failed")
	}
	return nil
}

func analyzeImports(name string, file *ast.File) []finding {
	store := strings.HasSuffix(name, "_cache.go") || strings.HasSuffix(name, "_store.go")
	repository := strings.HasSuffix(name, "_repository.go")

	var findings []finding
	for _, spec := range file.Imports {
		importPath, err := strconv.Unquote(spec.Path.Value)
		if err != nil {
			continue
		}
		switch {
		case store && isPostgresImport(importPath):
			findings = append(findings, finding{
				pos:  spec.Pos(),
				rule: "store-postgres-import",
				message: fmt.Sprintf(
					"cache and store files must not import %s; the feature service rebuilds them from the repository (%s)",
					importPath,
					convention,
				),
			})
		case repository && isProviderImport(importPath):
			findings = append(findings, finding{
				pos:  spec.Pos(),
				rule: "repository-provider-import",
				message: fmt.Sprintf(
					"repository files must not import provider client %s; repositories reach only PostgreSQL (%s)",
					importPath,
					convention,
				),
			})
		case !store && strings.HasPrefix(importPath, valkeyImportPrefix):
			findings = append(findings, finding{
				pos:  spec.Pos(),
				rule: "valkey-outside-store",
				message: fmt.Sprintf(
					"only cache and store files may import %s; construct the cache at the composition root and pass it to the service (%s)",
					importPath,
					convention,
				),
			})
		}
	}
	return findings
}

func isPostgresImport(importPath string) bool {
	return strings.HasPrefix(importPath, "github.com/jackc/") ||
		strings.HasPrefix(importPath, sqlcImportPrefix) ||
		hasPathPrefix(importPath, postgresImportPrefix)
}

func isProviderImport(importPath string) bool {
	if strings.HasPrefix(importPath, infraImportPrefix) {
		return !hasPathPrefix(importPath, postgresImportPrefix)
	}
	for _, prefix := range providerImportPrefixes {
		if strings.HasPrefix(importPath, prefix) {
			return true
		}
	}
	return false
}

func hasPathPrefix(importPath, prefix string) bool {
	return importPath == prefix || strings.HasPrefix(importPath, prefix+"/")
}

// analyze must receive every handwritten repository file of one package:
// statements reached through package functions and methods on the same
// receiver count toward the caller.
func analyze(files ...*ast.File) []finding {
	var findings []finding
	var funcs []*funcStatements
	for _, file := range files {
		fileFindings, fileFuncs := analyzeFile(file)
		findings = append(findings, fileFindings...)
		funcs = append(funcs, fileFuncs...)
	}

	pkg := packageStatements{funcs: map[string]*funcStatements{}, counts: map[string]int{}}
	for _, fn := range funcs {
		pkg.funcs[fn.key] = fn
	}
	for _, fn := range funcs {
		if f, ok := pkg.singleStatement(fn); ok {
			findings = append(findings, f)
		}
	}
	sort.Slice(findings, func(i, j int) bool { return findings[i].pos < findings[j].pos })
	return findings
}

func analyzeFile(file *ast.File) ([]finding, []*funcStatements) {
	a := fileAnalysis{
		sqlc:         map[string]bool{},
		uuid:         map[string]bool{},
		pgtype:       map[string]bool{},
		time:         map[string]bool{},
		constructors: map[string]bool{},
	}
	for _, spec := range file.Imports {
		importPath, err := strconv.Unquote(spec.Path.Value)
		if err != nil {
			continue
		}
		name := path.Base(importPath)
		if spec.Name != nil {
			name = spec.Name.Name
		}
		switch {
		case strings.HasPrefix(importPath, sqlcImportPrefix):
			a.sqlc[name] = true
		case importPath == "github.com/jackc/pgx/v5/pgtype":
			a.pgtype[name] = true
		case importPath == "time":
			a.time[name] = true
		case path.Base(importPath) == "uuid":
			a.uuid[name] = true
		}
	}

	for _, decl := range file.Decls {
		fn, ok := decl.(*ast.FuncDecl)
		if ok && fn.Type.Results != nil && len(fn.Type.Results.List) > 0 && a.isQueriesType(fn.Type.Results.List[0].Type) {
			a.constructors[fn.Name.Name] = true
		}
	}

	var findings []finding
	var funcs []*funcStatements
	for _, decl := range file.Decls {
		if fn, ok := decl.(*ast.FuncDecl); ok && fn.Body != nil {
			fnFindings, statements := a.analyzeFunc(fn)
			findings = append(findings, fnFindings...)
			funcs = append(funcs, statements)
		}
	}
	return findings, funcs
}

type funcStatements struct {
	key   string
	name  string
	steps []statementStep
}

// statementStep is a direct statement when callee is empty, otherwise a call to
// the package function or receiver method with that key. Steps in loops repeat.
type statementStep struct {
	pos    token.Pos
	callee string
	repeat bool
}

type packageStatements struct {
	funcs  map[string]*funcStatements
	counts map[string]int
}

func (p packageStatements) count(key string) int {
	if n, ok := p.counts[key]; ok {
		return n
	}
	fn := p.funcs[key]
	if fn == nil {
		return 0
	}

	p.counts[key] = 0
	n := 0
	for _, step := range fn.steps {
		n += p.stepCount(step)
	}
	p.counts[key] = min(n, 2)
	return p.counts[key]
}

func (p packageStatements) stepCount(step statementStep) int {
	n := 1
	if step.callee != "" {
		n = p.count(step.callee)
	}
	if step.repeat {
		n *= 2
	}
	return n
}

func (p packageStatements) singleStatement(fn *funcStatements) (finding, bool) {
	total := 0
	var pos token.Pos
	var callee string
	for _, step := range fn.steps {
		n := p.stepCount(step)
		if n > 0 && step.callee != "" && callee == "" {
			callee = p.funcs[step.callee].name
		}
		total += n
		if total > 1 && pos == token.NoPos {
			pos = step.pos
		}
	}
	if total <= 1 {
		return finding{}, false
	}

	message := fmt.Sprintf(
		"%s issues more than one database statement (statements in loops count repeatedly)",
		fn.name,
	)
	if callee != "" {
		message = fmt.Sprintf(
			"%s issues more than one database statement, including through its call to %s "+
				"(statements in loops count repeatedly)",
			fn.name,
			callee,
		)
	}
	return finding{
		pos:  pos,
		rule: "single-statement",
		message: fmt.Sprintf(
			"%s; use one coherent join or CTE when the data needs one snapshot, or compose statements in the "+
				"feature service or application layer (%s)",
			message,
			convention,
		),
	}, true
}

type fileAnalysis struct {
	sqlc         map[string]bool
	uuid         map[string]bool
	pgtype       map[string]bool
	time         map[string]bool
	constructors map[string]bool
	queryVars    map[string]bool
}

func (a *fileAnalysis) analyzeFunc(fn *ast.FuncDecl) ([]finding, *funcStatements) {
	statements := &funcStatements{key: fn.Name.Name, name: fn.Name.Name}
	receiverType, receiverVar := receiver(fn)
	if receiverType != "" {
		statements.key = receiverType + "." + fn.Name.Name
	}

	a.queryVars = map[string]bool{}
	for _, field := range fn.Type.Params.List {
		if a.isQueriesType(field.Type) {
			for _, name := range field.Names {
				a.queryVars[name.Name] = true
			}
		}
	}

	var findings []finding
	if a.isPrimitiveConversion(fn.Type) {
		findings = append(findings, finding{
			pos:     fn.Pos(),
			rule:    "primitive-conversion",
			message: fmt.Sprintf("%s converts primitive PostgreSQL values; use shared helpers in infra/postgres (%s)", fn.Name.Name, convention),
		})
	}
	var stack []ast.Node
	ast.Inspect(fn.Body, func(n ast.Node) bool {
		if n == nil {
			stack = stack[:len(stack)-1]
			return true
		}
		stack = append(stack, n)

		switch n := n.(type) {
		case *ast.AssignStmt:
			a.bind(n.Lhs, n.Rhs)
		case *ast.ValueSpec:
			names := make([]ast.Expr, len(n.Names))
			for i, name := range n.Names {
				names[i] = name
			}
			a.bind(names, n.Values)
			if n.Type != nil && a.isQueriesType(n.Type) {
				for _, name := range n.Names {
					a.queryVars[name.Name] = true
				}
			}
		case *ast.CallExpr:
			if ident, ok := ast.Unparen(n.Fun).(*ast.Ident); ok {
				statements.steps = append(statements.steps, statementStep{
					pos:    n.Pos(),
					callee: ident.Name,
					repeat: inLoop(stack),
				})
			}
			sel, ok := ast.Unparen(n.Fun).(*ast.SelectorExpr)
			if !ok {
				return true
			}
			switch {
			case transactionCalls[sel.Sel.Name]:
				findings = append(findings, finding{
					pos:     n.Pos(),
					rule:    "transaction-control",
					message: fmt.Sprintf("%s must not call %s; repositories receive an executor and the application owns transactions (%s)", fn.Name.Name, sel.Sel.Name, convention),
				})
			case isPackage(sel.X, a.uuid) && strings.HasPrefix(sel.Sel.Name, "New"):
				findings = append(findings, finding{
					pos:     n.Pos(),
					rule:    "id-allocation",
					message: fmt.Sprintf("%s must not allocate IDs; the feature service allocates them and passes them in (%s)", fn.Name.Name, convention),
				})
			case isIdent(sel.X, receiverVar):
				statements.steps = append(statements.steps, statementStep{
					pos:    n.Pos(),
					callee: receiverType + "." + sel.Sel.Name,
					repeat: inLoop(stack),
				})
			case executorMethods[sel.Sel.Name] || (sel.Sel.Name != "WithTx" && a.isQueries(sel.X)):
				statements.steps = append(statements.steps, statementStep{pos: n.Pos(), repeat: inLoop(stack)})
			}
		}
		return true
	})
	return findings, statements
}

func receiver(fn *ast.FuncDecl) (string, string) {
	if fn.Recv == nil || len(fn.Recv.List) == 0 {
		return "", ""
	}
	field := fn.Recv.List[0]
	expr := field.Type
	if star, ok := expr.(*ast.StarExpr); ok {
		expr = star.X
	}
	ident, ok := expr.(*ast.Ident)
	if !ok {
		return "", ""
	}
	if len(field.Names) == 0 {
		return ident.Name, ""
	}
	return ident.Name, field.Names[0].Name
}

func (a *fileAnalysis) isPrimitiveConversion(fn *ast.FuncType) bool {
	if fn.Params.NumFields() == 0 || fn.Results.NumFields() == 0 {
		return false
	}
	postgresValue := false
	for _, fields := range []*ast.FieldList{fn.Params, fn.Results} {
		for _, field := range fields.List {
			primitive, pg := a.primitiveType(field.Type)
			if !primitive {
				return false
			}
			postgresValue = postgresValue || pg
		}
	}
	return postgresValue
}

func (a *fileAnalysis) primitiveType(expr ast.Expr) (bool, bool) {
	switch expr := ast.Unparen(expr).(type) {
	case *ast.StarExpr:
		return a.primitiveType(expr.X)
	case *ast.ArrayType:
		return a.primitiveType(expr.Elt)
	case *ast.Ident:
		switch expr.Name {
		case "bool", "string", "byte", "rune", "int", "int8", "int16", "int32", "int64", "uint", "uint8", "uint16", "uint32", "uint64", "float32", "float64", "error":
			return true, false
		}
	case *ast.SelectorExpr:
		if isPackage(expr.X, a.pgtype) {
			return true, true
		}
		return (isPackage(expr.X, a.time) && expr.Sel.Name == "Time") ||
			(isPackage(expr.X, a.uuid) && expr.Sel.Name == "UUID"), false
	}
	return false, false
}

func (a *fileAnalysis) bind(lhs, rhs []ast.Expr) {
	for i, target := range lhs {
		ident, ok := target.(*ast.Ident)
		if !ok {
			continue
		}
		var value ast.Expr
		switch {
		case len(lhs) == len(rhs):
			value = rhs[i]
		case len(rhs) == 1 && i == 0:
			value = rhs[0]
		default:
			continue
		}
		if a.isQueries(value) {
			a.queryVars[ident.Name] = true
		} else {
			delete(a.queryVars, ident.Name)
		}
	}
}

func (a *fileAnalysis) isQueries(expr ast.Expr) bool {
	switch e := ast.Unparen(expr).(type) {
	case *ast.Ident:
		return a.queryVars[e.Name]
	case *ast.CallExpr:
		switch fun := ast.Unparen(e.Fun).(type) {
		case *ast.Ident:
			return a.constructors[fun.Name]
		case *ast.SelectorExpr:
			switch {
			case isPackage(fun.X, a.sqlc):
				return fun.Sel.Name == "New"
			case fun.Sel.Name == "WithTx":
				return a.isQueries(fun.X)
			default:
				return a.constructors[fun.Sel.Name]
			}
		}
	}
	return false
}

func (a *fileAnalysis) isQueriesType(expr ast.Expr) bool {
	if star, ok := expr.(*ast.StarExpr); ok {
		expr = star.X
	}
	sel, ok := expr.(*ast.SelectorExpr)
	return ok && sel.Sel.Name == "Queries" && isPackage(sel.X, a.sqlc)
}

func isIdent(expr ast.Expr, name string) bool {
	ident, ok := expr.(*ast.Ident)
	return ok && ident.Name == name
}

func isPackage(expr ast.Expr, names map[string]bool) bool {
	ident, ok := expr.(*ast.Ident)
	return ok && names[ident.Name]
}

func inLoop(stack []ast.Node) bool {
	node := stack[len(stack)-1]
	for _, ancestor := range stack[:len(stack)-1] {
		switch loop := ancestor.(type) {
		case *ast.ForStmt:
			if contains(loop.Cond, node) || contains(loop.Post, node) || contains(loop.Body, node) {
				return true
			}
		case *ast.RangeStmt:
			if contains(loop.Body, node) {
				return true
			}
		}
	}
	return false
}

func contains(outer, inner ast.Node) bool {
	return outer != nil && outer.Pos() <= inner.Pos() && inner.End() <= outer.End()
}
