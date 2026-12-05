package main

import (
	"encoding/json"
	"fmt"
	"go/ast"
	"go/token"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"sort"
	"strings"

	pg_query "github.com/pganalyze/pg_query_go/v6"
)

var (
	approvedSecondServices = map[string]bool{
		"features/authz.NewRoles":       true,
		"features/identity.NewDeletion": true,
		"features/identity.NewExpiry":   true,
		"features/identity.NewReader":   true,
		"features/profile.NewAvatars":   true,
	}
	secretColumn = regexp.MustCompile(`(?i)hash|password|digest|secret|token`)
	// wholeRowFunction matches whole-row functions called in attribute notation (a.to_jsonb). It lists known ones
	// only: a.f calls any f(accounts), so a complete check would need the schema.
	wholeRowFunction = regexp.MustCompile(`(?i)^(to_jsonb?|row_to_json|text|hstore)$`)
	devImagePull     = regexp.MustCompile(`(?s)oci\.pull\((.*?)\n\)`)
	pullName         = regexp.MustCompile(`name = "(tadoku_dev_[a-z0-9_]+)"`)
	pullTag          = regexp.MustCompile(`\btag = "([^"]*)"`)
	moduleComment    = regexp.MustCompile(`(?m)#.*$`)
	pullDigest       = regexp.MustCompile(`\bdigest = "sha256:[0-9a-f]{64}"`)
	majorVersion     = regexp.MustCompile(`^[0-9]+$`)
)

type declaration struct {
	location string
	dir      string
	name     string
	value    string
}

// index collects declarations and cross-package references of handwritten, non-test Tadoku API files.
type index struct {
	refs      map[string]map[string]bool
	jobs      []declaration
	domain    []declaration
	constants []declaration
	services  map[string][]declaration
	optional  []declaration
}

func newIndex() *index {
	return &index{refs: map[string]map[string]bool{}, services: map[string][]declaration{}}
}

func (x *index) add(rel string, fset *token.FileSet, file *ast.File) {
	s := newSource(rel, file)
	if !s.api || s.test {
		return
	}
	dir := path.Dir(s.rel)
	at := func(pos token.Pos, name, value string) declaration {
		return declaration{
			location: fmt.Sprintf("%s:%d", rel, fset.Position(pos).Line),
			dir:      dir,
			name:     name,
			value:    value,
		}
	}
	ast.Inspect(file, func(node ast.Node) bool {
		if selector, ok := node.(*ast.SelectorExpr); ok {
			if importPath, name := s.ref(selector); strings.HasPrefix(importPath, apiModule) {
				key := strings.TrimPrefix(importPath, apiModule) + "." + name
				if x.refs[key] == nil {
					x.refs[key] = map[string]bool{}
				}
				x.refs[key][dir] = true
			}
		}
		return true
	})
	feature := strings.HasPrefix(dir, "features/")
	for _, decl := range file.Decls {
		switch decl := decl.(type) {
		case *ast.GenDecl:
			for _, spec := range decl.Specs {
				switch spec := spec.(type) {
				case *ast.TypeSpec:
					if spec.Name.IsExported() && dir == "domain/jobs" {
						x.jobs = append(x.jobs, at(spec.Pos(), spec.Name.Name, ""))
					}
					if spec.Name.IsExported() && s.in("domain/") && dir != "domain/jobs" {
						x.domain = append(x.domain, at(spec.Pos(), spec.Name.Name, ""))
					}
				case *ast.ValueSpec:
					for i, name := range spec.Names {
						if name.IsExported() && s.in("domain/") && dir != "domain/jobs" {
							x.domain = append(x.domain, at(name.Pos(), name.Name, ""))
						}
						if feature && len(spec.Values) == len(spec.Names) {
							value := constantText(s, spec.Values[i])
							if value != "" && (decl.Tok == token.CONST || strings.HasPrefix(value, "regexp ")) {
								x.constants = append(x.constants, at(name.Pos(), name.Name, value))
							}
						}
					}
				}
			}
		case *ast.FuncDecl:
			name := decl.Name.Name
			if decl.Recv == nil && decl.Name.IsExported() && s.in("domain/") && dir != "domain/jobs" {
				x.domain = append(x.domain, at(decl.Pos(), name, ""))
			}
			if !feature || !strings.HasSuffix(s.rel, "_service.go") {
				continue
			}
			if decl.Recv == nil && decl.Name.IsExported() && strings.HasPrefix(name, "New") {
				x.services[dir] = append(x.services[dir], at(decl.Pos(), name, ""))
			}
			if decl.Recv != nil && decl.Body != nil && len(decl.Recv.List[0].Names) == 1 && !declaresMainService(file) {
				receiver := decl.Recv.List[0].Names[0].Name
				ast.Inspect(decl.Body, func(node ast.Node) bool {
					if binary, ok := node.(*ast.BinaryExpr); ok && (binary.Op == token.EQL || binary.Op == token.NEQ) &&
						isIdent(binary.Y, "nil") && isFieldOf(binary.X, receiver) {
						x.optional = append(x.optional, at(binary.Pos(), "", ""))
					}
					return true
				})
			}
		}
	}
}

func (x *index) report(report func(location, rule, message string)) {
	for _, job := range x.jobs {
		if len(x.refs["domain/jobs."+job.name]) == 0 {
			report(
				job.location,
				"unused-job",
				"delete "+job.name+": no handler, registration or producer references it",
			)
		}
	}
	owners, firstDecl := map[string]map[string]bool{}, map[string]declaration{}
	for _, value := range x.domain {
		if _, ok := firstDecl[value.dir]; !ok {
			firstDecl[value.dir], owners[value.dir] = value, map[string]bool{}
		}
		for dir := range x.refs[value.dir+"."+value.name] {
			if parts := strings.SplitN(dir, "/", 3); parts[0] == "features" {
				dir = parts[0] + "/" + parts[1]
			}
			if dir != value.dir {
				owners[value.dir][dir] = true
			}
		}
	}
	for _, dir := range sortedKeys(owners) {
		for owner := range owners[dir] {
			if len(owners[dir]) == 1 && strings.HasPrefix(owner, "features/") {
				report(
					firstDecl[dir].location,
					"single-feature-domain",
					"only "+owner+" uses "+dir+"; keep it in that feature's domain.go",
				)
			}
		}
	}
	first := map[string]string{}
	for _, constant := range x.constants {
		key := constant.name + "=" + constant.value
		feature := strings.Join(strings.SplitN(constant.dir, "/", 3)[:2], "/")
		if other, ok := first[key]; ok && other != feature {
			report(
				constant.location,
				"duplicated-constant",
				constant.name+" is also declared in "+other+"; move the shared value to domain/",
			)
		} else if !ok {
			first[key] = feature
		}
	}
	for _, dir := range sortedKeys(x.services) {
		for _, service := range x.services[dir] {
			if service.name != "NewService" && !approvedSecondServices[dir+"."+service.name] {
				report(
					service.location,
					"extra-service",
					"a feature exposes one service; a second needs a disjoint caller and maintainer approval",
				)
			}
		}
	}
	for _, check := range x.optional {
		report(
			check.location,
			"optional-dependency",
			"services take every dependency in the constructor; no optional dependencies",
		)
	}
}

// constantText returns a comparable text for literal values and regexp.MustCompile of a literal.
func constantText(s *source, expr ast.Expr) string {
	if literal, ok := expr.(*ast.BasicLit); ok {
		return literal.Value
	}
	if call, ok := expr.(*ast.CallExpr); ok && s.is(call.Fun, "regexp", "MustCompile") && len(call.Args) == 1 {
		if literal, ok := call.Args[0].(*ast.BasicLit); ok {
			return "regexp " + literal.Value
		}
	}
	return ""
}

func isFieldOf(expr ast.Expr, receiver string) bool {
	selector, ok := expr.(*ast.SelectorExpr)
	return ok && isIdent(selector.X, receiver)
}

func analyzeGenerated(rel string, file *ast.File) []finding {
	var out []finding
	if !strings.HasPrefix(rel, apiDir+"generated/sqlc/identity/reads/") {
		return nil
	}
	secret := func(pos token.Pos) {
		out = append(out, finding{pos: pos, rule: "secret-read",
			message: "identity reads never select password or token hashes; read them in the identity repository",
		})
	}
	ast.Inspect(file, func(node ast.Node) bool {
		switch node := node.(type) {
		case *ast.Field:
			for _, name := range node.Names {
				if secretColumn.MatchString(name.Name) {
					secret(name.Pos())
				}
			}
		case *ast.BasicLit:
			if node.Kind == token.STRING && strings.Contains(node.Value, "-- name:") && selectsSecret(node.Value) {
				secret(node.Pos())
			}
		}
		return true
	})
	return out
}

// selectsSecret reports whether a sqlc query can return a secret column or a whole row. Identity reads must be plain
// SELECTs; anything it can't parse or follow counts as a secret (fail closed).
func selectsSecret(literal string) bool {
	query := strings.Trim(literal, "`\"")
	tree, err := pg_query.ParseToJSON(query)
	if err != nil {
		return true
	}
	var root map[string]any
	if err := json.Unmarshal([]byte(tree), &root); err != nil {
		return true
	}
	for _, item := range listField(root, "stmts") {
		stmt, _ := item.(map[string]any)["stmt"].(map[string]any)
		selectStmt, ok := stmt["SelectStmt"].(map[string]any)
		if !ok || selectReturnsSecret(selectStmt, nil) {
			return true
		}
	}
	return false
}

// selectReturnsSecret checks a SELECT's targets against its own relations and those of the queries around it (outer).
func selectReturnsSecret(stmt map[string]any, outer map[string]bool) bool {
	if _, into := stmt["intoClause"]; into {
		return true
	}
	relations := map[string]bool{}
	for name := range outer {
		relations[name] = true
	}
	if with, ok := stmt["withClause"].(map[string]any); ok {
		for _, item := range listField(with, "ctes") {
			cte, _ := item.(map[string]any)["CommonTableExpr"].(map[string]any)
			relations[stringField(cte, "ctename")] = true
			query, _ := cte["ctequery"].(map[string]any)
			nested, ok := query["SelectStmt"].(map[string]any)
			if !ok || selectReturnsSecret(nested, relations) {
				return true
			}
		}
	}
	for _, side := range []string{"larg", "rarg"} {
		if nested, ok := stmt[side].(map[string]any); ok && selectReturnsSecret(nested, relations) {
			return true
		}
	}
	var fromSecret func(any) bool
	fromSecret = func(item any) bool {
		node, _ := item.(map[string]any)
		if rangeVar, ok := node["RangeVar"].(map[string]any); ok {
			relations[stringField(rangeVar, "relname")] = true
			alias, _ := rangeVar["alias"].(map[string]any)
			relations[stringField(alias, "aliasname")] = true
			return len(listField(alias, "colnames")) > 0
		}
		if join, ok := node["JoinExpr"].(map[string]any); ok {
			_, aliased := join["alias"]
			_, usingAliased := join["join_using_alias"]
			return aliased || usingAliased || fromSecret(join["larg"]) || fromSecret(join["rarg"])
		}
		if sub, ok := node["RangeSubselect"].(map[string]any); ok {
			if alias, ok := sub["alias"].(map[string]any); ok {
				relations[stringField(alias, "aliasname")] = true
			}
			query, _ := sub["subquery"].(map[string]any)
			nested, ok := query["SelectStmt"].(map[string]any)
			return !ok || selectReturnsSecret(nested, relations)
		}
		return true
	}
	for _, item := range listField(stmt, "fromClause") {
		if fromSecret(item) {
			return true
		}
	}
	for _, target := range listField(stmt, "targetList") {
		resTarget, _ := target.(map[string]any)["ResTarget"].(map[string]any)
		if valueReturnsSecret(resTarget["val"], relations) {
			return true
		}
	}
	return valueReturnsSecret(stmt["valuesLists"], relations)
}

// valueReturnsSecret checks a target expression; a subquery in it is checked by its targets only, not its WHERE.
func valueReturnsSecret(value any, relations map[string]bool) bool {
	switch value := value.(type) {
	case map[string]any:
		if ref, ok := value["ColumnRef"].(map[string]any); ok {
			fields := listField(ref, "fields")
			for _, field := range fields {
				if _, star := field.(map[string]any)["A_Star"]; star {
					return true
				}
			}
			last, _ := fields[len(fields)-1].(map[string]any)["String"].(map[string]any)
			name := stringField(last, "sval")
			return secretColumn.MatchString(name) || len(fields) == 1 && relations[name] ||
				len(fields) > 1 && wholeRowFunction.MatchString(name)
		}
		if nested, ok := value["SelectStmt"].(map[string]any); ok {
			return selectReturnsSecret(nested, relations)
		}
		if link, ok := value["SubLink"].(map[string]any); ok {
			query, _ := link["subselect"].(map[string]any)
			nested, ok := query["SelectStmt"].(map[string]any)
			if stringField(link, "subLinkType") != "EXISTS_SUBLINK" && (!ok || selectReturnsSecret(nested, relations)) {
				return true
			}
			return valueReturnsSecret(link["testexpr"], relations)
		}
		for _, child := range value {
			if valueReturnsSecret(child, relations) {
				return true
			}
		}
	case []any:
		for _, child := range value {
			if valueReturnsSecret(child, relations) {
				return true
			}
		}
	}
	return false
}

func listField(node map[string]any, key string) []any {
	list, _ := node[key].([]any)
	return list
}

func stringField(node map[string]any, key string) string {
	value, _ := node[key].(string)
	return value
}

func checkModule(root string, report func(location, rule, message string)) error {
	content, err := os.ReadFile(filepath.Join(root, "MODULE.bazel"))
	if os.IsNotExist(err) {
		return nil
	}
	if err != nil {
		return err
	}
	text := moduleComment.ReplaceAllString(string(content), "")
	for _, match := range devImagePull.FindAllStringSubmatchIndex(text, -1) {
		body := text[match[2]:match[3]]
		name := pullName.FindStringSubmatch(body)
		if name == nil {
			continue
		}
		tag := pullTag.FindStringSubmatch(body)
		if tag == nil || !majorVersion.MatchString(tag[1]) || !pullDigest.MatchString(body) {
			location := fmt.Sprintf("MODULE.bazel:%d", strings.Count(text[:match[0]], "\n")+1)
			report(location, "dev-image-pin", name[1]+" needs a major-version tag and an immutable sha256 digest")
		}
	}
	return nil
}

func sortedKeys[V any](m map[string]V) []string {
	keys := make([]string, 0, len(m))
	for key := range m {
		keys = append(keys, key)
	}
	sort.Strings(keys)
	return keys
}

// declaresMainService reports whether a service file holds the feature's NewService; only second services must avoid
// optional dependencies.
func declaresMainService(file *ast.File) bool {
	for _, decl := range file.Decls {
		if function, ok := decl.(*ast.FuncDecl); ok && function.Recv == nil && function.Name.Name == "NewService" {
			return true
		}
	}
	return false
}
