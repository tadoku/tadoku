package e2e_test

import (
	"bytes"
	"errors"
	"fmt"
	"go/ast"
	"go/parser"
	"go/token"
	"go/types"
	"io/fs"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"slices"
	"strconv"
	"strings"
	"testing"
)

// fixtureRule checks the checked-in fixtures under root and returns one message per violation.
type fixtureRule func(root string) ([]string, error)

var fixtureRules = []struct {
	name  string
	check fixtureRule
}{
	{"repeated_case_seed", lintRepeatedSeeds},
	{"tenant_registration", lintTenantRegistrations},
	{"request_body", lintRequestBodies},
	{"request_credentials", lintRequestCredentials},
	{"cast_hashes", lintCastHashes},
	{"cast_deletes", lintCastDeletes},
	{"baseline_subjects", lintBaselineSubjects},
	{"session_cookies", lintSessionCookies},
	{"verify_order", lintVerifyOrder},
	{"cast_members", lintCastMembers},
	{"role_seed_tenants", lintRoleSeedTenants},
	{"journey_registrations", func(string) ([]string, error) { return lintJourneyRegistrations(".") }},
	{"source_baseline_subjects", func(string) ([]string, error) { return lintSourceBaselineSubjects(".") }},
}

func TestFixtureLint(t *testing.T) {
	t.Parallel()
	for _, rule := range fixtureRules {
		t.Run(rule.name, func(t *testing.T) {
			t.Parallel()
			problems, err := rule.check("testdata")
			if err != nil {
				t.Fatal(err)
			}
			for _, problem := range problems {
				t.Error(problem)
			}
		})
	}
}

func lintRepeatedSeeds(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		parts := strings.Split(name, "/")
		base := parts[len(parts)-1]
		if len(parts) != 3 || parts[0] == "journeys" || len(contents) == 0 ||
			(base != "setup.sql" && base != "finalize.sql" && base != "relationships.json") {
			return nil
		}
		operationSeed, err := os.ReadFile(filepath.Join(root, parts[0], base))
		if errors.Is(err, os.ErrNotExist) {
			return nil
		}
		if err != nil {
			return err
		}
		if bytes.Equal(contents, operationSeed) {
			problems = append(problems, fmt.Sprintf(
				"%s repeats %s/%s; delete it to inherit the operation seed",
				name,
				parts[0],
				base,
			))
		}
		return nil
	})
	return problems, err
}

var (
	tenantInsertPattern     = regexp.MustCompile(`(?is)\binsert\s+into\s+(?:public\.)?tenants\b[^;]*`)
	tenantOnConflictPattern = regexp.MustCompile(`(?is)\bon\s+conflict\s*\(\s*key\s*\)\s*do\s+nothing\b`)
)

func lintTenantRegistrations(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		if !strings.HasSuffix(name, ".sql") {
			return nil
		}
		for _, statement := range tenantInsertPattern.FindAll(contents, -1) {
			if !tenantOnConflictPattern.Match(statement) {
				problems = append(problems, fmt.Sprintf(
					"%s registers a tenant without on conflict (key) do nothing, so a second case seed fails", name))
			}
		}
		return nil
	})
	return problems, err
}

var bcryptCostPattern = regexp.MustCompile(`\$2[aby]\$([0-9]{2})\$`)

// lintCastHashes keeps fixture password hashes at cost 4, except the production-cost fixtures that timing and
// password-policy checks use, which keep production cost 12.
func lintCastHashes(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		if !strings.HasSuffix(name, ".sql") {
			return nil
		}
		want := "04"
		if strings.Contains(path.Base(name), "production-password-cost") {
			want = "12"
		}
		for _, match := range bcryptCostPattern.FindAllSubmatch(contents, -1) {
			if string(match[1]) != want {
				problems = append(problems, fmt.Sprintf(
					"%s has a cost-%s password hash, want cost %s",
					name,
					match[1],
					want,
				))
			}
		}
		return nil
	})
	return problems, err
}

var (
	uuidPattern          = regexp.MustCompile(`[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}`)
	setupSeedPattern     = regexp.MustCompile(`(^|/)setup(\.[a-z0-9_-]+)?\.sql$`)
	accountDeletePattern = regexp.MustCompile(`(?is)\bdelete\s+from\s+(?:public\.)?(?:users|accounts)\b[^;]*`)
	// Test safety: the only setup deletes the lint can check name the deleted rows by UUID.
	idDeletePattern = regexp.MustCompile(`(?is)\bwhere\s+(?:user_)?id\s*(?:=\s*'[0-9a-f-]{36}'|` +
		`in\s*\(\s*'[0-9a-f-]{36}'(?:\s*,\s*'[0-9a-f-]{36}')*\s*\))\s*$`)
)

// lintCastDeletes refuses a setup seed that deletes a member of the account cast: accounts.sql runs after it and
// restores the member, so the removal belongs in finalize.sql.
func lintCastDeletes(root string) ([]string, error) {
	accounts, err := os.ReadFile(filepath.Join(root, "accounts.sql"))
	if err != nil {
		return nil, err
	}
	cast := uuidPattern.FindAllString(string(accounts), -1)

	var problems []string
	err = walkFixtures(root, func(name string, contents []byte) error {
		if !setupSeedPattern.MatchString(name) {
			return nil
		}
		for _, statement := range accountDeletePattern.FindAllString(string(contents), -1) {
			if !idDeletePattern.MatchString(statement) {
				problems = append(problems, fmt.Sprintf(
					"%s deletes users or accounts by something other than id or user_id UUIDs; name the rows so the "+
						"lint can tell they are not in the cast", name))
				continue
			}
			for _, id := range uuidPattern.FindAllString(statement, -1) {
				if slices.Contains(cast, id) {
					problems = append(problems, fmt.Sprintf(
						"%s deletes cast member %s, which accounts.sql restores; delete it in finalize.sql", name, id))
				}
			}
		}
		return nil
	})
	return problems, err
}

// lintBaselineSubjects keeps the production baseline's subjects out of every fixture input, so scenarios only read
// the baseline and no seed or request grants, bans or creates its subjects. Goldens and verify results may show them.
func lintBaselineSubjects(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		if base := path.Base(name); base == "golden.http" || base == "verify.json" {
			return nil
		}
		for _, subject := range baselineSubjectIDs() {
			if bytes.Contains(contents, []byte(subject)) {
				problems = append(problems, fmt.Sprintf(
					"%s names production baseline subject %s; scenarios only read the baseline",
					name,
					subject,
				))
			}
		}
		return nil
	})
	return problems, err
}

var (
	sqlCommentPattern = regexp.MustCompile(`(?s)--[^\n]*|/\*.*?\*/`)
	topLevelFrom      = regexp.MustCompile(`(?i)\b(?:from|values)\b`)
	topLevelOrderBy   = regexp.MustCompile(`(?i)\border\s+by\b`)
)

// lintVerifyOrder requires a verify query that reads rows to end with order by, so the aggregated result is
// deterministic. A query without a top-level from or values returns one row.
func lintVerifyOrder(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		if path.Base(name) != "verify.sql" {
			return nil
		}
		query := topLevelSQL(sqlCommentPattern.ReplaceAllString(string(contents), ""))
		froms := topLevelFrom.FindAllStringIndex(query, -1)
		if len(froms) == 0 {
			return nil
		}
		orders := topLevelOrderBy.FindAllStringIndex(query, -1)
		if len(orders) == 0 || orders[len(orders)-1][0] < froms[len(froms)-1][0] {
			problems = append(problems, fmt.Sprintf("%s must end with order by", name))
		}
		return nil
	})
	return problems, err
}

// topLevelSQL blanks parenthesized text and string literals so only the outermost statement's keywords remain.
func topLevelSQL(query string) string {
	var out strings.Builder
	depth, quoted := 0, false
	for _, r := range query {
		switch {
		case r == '\'':
			quoted = !quoted
		case quoted:
		case r == '(':
			depth++
		case r == ')':
			depth--
		case depth == 0:
			out.WriteRune(r)
			continue
		}
		out.WriteRune(' ')
	}
	return out.String()
}

// walkFixtures calls fn with every file under root, named by its slash-separated path relative to root. Bazel
// runfiles are symlinks, so it reads through them.
func walkFixtures(root string, fn func(name string, contents []byte) error) error {
	return filepath.WalkDir(root, func(file string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() {
			return err
		}
		name, err := filepath.Rel(root, file)
		if err != nil {
			return err
		}
		contents, err := os.ReadFile(file)
		if err != nil {
			return err
		}
		return fn(filepath.ToSlash(name), contents)
	})
}

var roleSeedTenantPattern = regexp.MustCompile(`(?i)\btenant\b`)

// lintRoleSeedTenants keeps the tenant column out of scenario role seeds: SeedTenant binds each role's tenant and the
// column default supplies it.
func lintRoleSeedTenants(root string) ([]string, error) {
	var problems []string
	err := walkFixtures(root, func(name string, contents []byte) error {
		base := path.Base(name)
		if base == "setup.sql" || !setupSeedPattern.MatchString(name) {
			return nil
		}
		if roleSeedTenantPattern.Match(sqlCommentPattern.ReplaceAll(contents, nil)) {
			problems = append(problems, fmt.Sprintf("%s names a tenant; let the column default supply it", name))
		}
		return nil
	})
	return problems, err
}

func baselineSubjectIDs() []string {
	var ids []string
	for _, relationship := range []fixtureRelationship{productionAdmin, productionBan} {
		_, id, _ := strings.Cut(relationship.Subject, ":")
		ids = append(ids, id)
	}
	return ids
}

// lintJourneyRegistrations requires every journey directory under root/testdata/journeys to be named by a journey
// step runner (runJourney* or runScenarioJourney*) in a test source in root, so no orphan journey counts towards
// coverage. A directory only resetJourney names holds seeds alone: nothing runs or checks its steps.
func lintJourneyRegistrations(root string) ([]string, error) {
	run, reset, problems, err := journeyRegistrations(root)
	if err != nil {
		return nil, err
	}
	entries, err := os.ReadDir(filepath.Join(root, journeysDir))
	if err != nil {
		return nil, err
	}
	for _, entry := range entries {
		switch {
		case !entry.IsDir() || run[entry.Name()]:
		case reset[entry.Name()]:
			files, err := os.ReadDir(filepath.Join(root, journeysDir, entry.Name()))
			if err != nil {
				return nil, err
			}
			for _, file := range files {
				if file.Name() != "setup.sql" && file.Name() != "relationships.json" {
					problems = append(problems, fmt.Sprintf(
						"%s/%s/%s is in a journey only resetJourney names, so no step sends or checks it; "+
							"run the journey's steps or delete it",
						journeysDir,
						entry.Name(),
						file.Name(),
					))
				}
			}
		default:
			problems = append(problems, fmt.Sprintf(
				"%s/%s/ is run by no journey test; add its step table or delete it",
				journeysDir,
				entry.Name(),
			))
		}
	}
	return problems, nil
}

// journeyRegistrations reads the journey runner calls that a Test function reaches, directly or through package
// functions it names, in the test sources the e2e target compiles in root. It returns the journeys whose steps a
// runner sends and the journeys only resetJourney names. A journey is the runner's first string parameter: a literal,
// a constant, including one that repeats its group's previous values, or a concatenation of them. It reports every
// call whose journey it cannot resolve. A reached call always runs: gopolicy's test-skip rule refuses t.Skip in tests.
func journeyRegistrations(root string) (run, reset map[string]bool, problems []string, err error) {
	files := token.NewFileSet()
	sources, problems, err := testSources(files, root)
	if err != nil {
		return nil, nil, nil, err
	}
	isRunner := func(name string) bool {
		return strings.HasPrefix(name, "runJourney") || strings.HasPrefix(name, "runScenarioJourney") ||
			name == "resetJourney"
	}
	constValues := map[*ast.ValueSpec][]ast.Expr{}
	for _, source := range sources {
		ast.Inspect(source, func(node ast.Node) bool {
			if decl, ok := node.(*ast.GenDecl); ok && decl.Tok == token.CONST {
				var values []ast.Expr
				for _, spec := range decl.Specs {
					spec := spec.(*ast.ValueSpec)
					if len(spec.Values) > 0 {
						values = spec.Values
					}
					constValues[spec] = values
				}
			}
			return true
		})
	}
	constants := map[string]ast.Expr{}
	journeyParameter := map[string]int{}
	for _, source := range sources {
		for _, decl := range source.Decls {
			switch decl := decl.(type) {
			case *ast.GenDecl:
				for _, spec := range decl.Specs {
					if spec, ok := spec.(*ast.ValueSpec); ok && decl.Tok == token.CONST {
						for index, name := range spec.Names {
							if values := constValues[spec]; index < len(values) {
								constants[name.Name] = values[index]
							}
						}
					}
				}
			case *ast.FuncDecl:
				if decl.Recv != nil || !isRunner(decl.Name.Name) {
					continue
				}
				position := 0
				for _, field := range decl.Type.Params.List {
					if kind, ok := field.Type.(*ast.Ident); ok && kind.Name == "string" {
						journeyParameter[decl.Name.Name] = position
						break
					}
					position += max(len(field.Names), 1)
				}
			}
		}
	}

	var resolve func(ast.Expr) (string, bool)
	resolve = func(expr ast.Expr) (string, bool) {
		switch expr := expr.(type) {
		case *ast.BasicLit:
			value, err := strconv.Unquote(expr.Value)
			return value, expr.Kind == token.STRING && err == nil
		case *ast.ParenExpr:
			return resolve(expr.X)
		case *ast.BinaryExpr:
			left, leftOK := resolve(expr.X)
			right, rightOK := resolve(expr.Y)
			return left + right, expr.Op == token.ADD && leftOK && rightOK
		case *ast.Ident:
			value, ok := constants[expr.Name]
			if expr.Obj != nil {
				spec, isSpec := expr.Obj.Decl.(*ast.ValueSpec)
				index := -1
				if isSpec {
					index = slices.IndexFunc(spec.Names, func(name *ast.Ident) bool { return name.Name == expr.Name })
				}
				ok = expr.Obj.Kind == ast.Con && index >= 0 && index < len(constValues[spec])
				if ok {
					value = constValues[spec][index]
				}
			}
			if ok {
				return resolve(value)
			}
		}
		return "", false
	}

	run, reset = map[string]bool{}, map[string]bool{}
	for _, decl := range reachedFunctions(sources) {
		if decl.Recv == nil && isRunner(decl.Name.Name) {
			continue
		}
		ast.Inspect(decl, func(node ast.Node) bool {
			call, ok := node.(*ast.CallExpr)
			if !ok {
				return true
			}
			runner, ok := call.Fun.(*ast.Ident)
			if !ok || !isRunner(runner.Name) {
				return true
			}
			position, declared := journeyParameter[runner.Name]
			var journey string
			declared = declared && position < len(call.Args)
			if declared {
				journey, declared = resolve(call.Args[position])
			}
			if !declared {
				problems = append(problems, fmt.Sprintf(
					"%s: the lint cannot resolve the journey %s runs; pass a string literal or constant",
					files.Position(call.Pos()),
					runner.Name,
				))
				return true
			}
			journey = strings.TrimPrefix(journey, journeysDir+"/")
			if runner.Name == "resetJourney" {
				reset[journey] = true
			} else {
				run[journey] = true
			}
			return true
		})
	}
	return run, reset, problems, nil
}

// lintSourceBaselineSubjects keeps the production baseline's subjects out of every test source but the one that
// seeds the baseline.
func lintSourceBaselineSubjects(root string) ([]string, error) {
	files, err := filepath.Glob(filepath.Join(root, "*.go"))
	if err != nil {
		return nil, err
	}
	var problems []string
	for _, file := range files {
		if filepath.Base(file) == "relationships_test.go" {
			continue
		}
		contents, err := os.ReadFile(file)
		if err != nil {
			return nil, err
		}
		for _, relationship := range []fixtureRelationship{productionAdmin, productionBan} {
			if _, id, _ := strings.Cut(relationship.Subject, ":"); bytes.Contains(contents, []byte(id)) {
				problems = append(problems, fmt.Sprintf(
					"%s names production baseline subject %s; only relationships_test.go seeds it",
					filepath.Base(file),
					id,
				))
			}
		}
	}
	return problems, nil
}

// reachedFunctions returns, in source order, the package functions and methods a Test function reaches by naming
// them, starting with the Test functions. Methods match by name alone.
func reachedFunctions(sources []*ast.File) []*ast.FuncDecl {
	declared := map[string][]*ast.FuncDecl{}
	var all, queue []*ast.FuncDecl
	for _, source := range sources {
		for _, decl := range source.Decls {
			decl, ok := decl.(*ast.FuncDecl)
			if !ok {
				continue
			}
			all = append(all, decl)
			declared[decl.Name.Name] = append(declared[decl.Name.Name], decl)
			params := decl.Type.Params.List
			if decl.Recv == nil && testFunctionPattern.MatchString(decl.Name.Name) && len(params) == 1 &&
				len(params[0].Names) <= 1 && types.ExprString(params[0].Type) == "*testing.T" {
				queue = append(queue, decl)
			}
		}
	}
	reached := map[*ast.FuncDecl]bool{}
	for len(queue) > 0 {
		decl := queue[0]
		queue = queue[1:]
		if reached[decl] || decl.Body == nil {
			continue
		}
		reached[decl] = true
		ast.Inspect(decl.Body, func(node ast.Node) bool {
			if ident, ok := node.(*ast.Ident); ok {
				queue = append(queue, declared[ident.Name]...)
			}
			return true
		})
	}
	return slices.DeleteFunc(all, func(decl *ast.FuncDecl) bool { return !reached[decl] })
}

var (
	testFunctionPattern    = regexp.MustCompile(`^Test(?:$|[^a-z])`)
	goTestSrcsPattern      = regexp.MustCompile(`(?s)\bgo_test\(.*?\bsrcs\s*=\s*\[(.*?)\]`)
	starlarkCommentPattern = regexp.MustCompile(`(?m)^((?:[^"#\n]|"(?:[^"\\\n]|\\.)*")*)#.*$`)
	quotedPattern          = regexp.MustCompile(`"([^"]+)"`)
)

// testSources parses the Go sources in root that the go_test in root/BUILD.bazel compiles, except the fixture lint's
// own, which hold fixtures rather than tests; the e2e target ships them as data. It reads the go_test rule's srcs with
// # comments removed, so a commented-out source counts as not compiled, and reports every Go source, the fixture
// lint's included, that the target does not compile, since Bazel never runs it.
func testSources(fileSet *token.FileSet, root string) ([]*ast.File, []string, error) {
	files, err := filepath.Glob(filepath.Join(root, "*.go"))
	if err != nil {
		return nil, nil, err
	}
	if len(files) == 0 {
		return nil, nil, fmt.Errorf("no Go sources in %s; add them to the target's data", root)
	}
	build, err := os.ReadFile(filepath.Join(root, "BUILD.bazel"))
	if err != nil {
		return nil, nil, err
	}
	srcs := goTestSrcsPattern.FindSubmatch(starlarkCommentPattern.ReplaceAll(build, []byte("$1")))
	if srcs == nil {
		return nil, nil, fmt.Errorf("no go_test srcs in %s/BUILD.bazel", root)
	}
	var compiled []string
	for _, match := range quotedPattern.FindAllSubmatch(srcs[1], -1) {
		compiled = append(compiled, string(match[1]))
	}
	var sources []*ast.File
	var problems []string
	for _, file := range files {
		base := filepath.Base(file)
		switch {
		case !slices.Contains(compiled, base):
			problems = append(problems, fmt.Sprintf(
				"%s is not in the go_test srcs of BUILD.bazel, so Bazel never runs it; run gazelle", base))
			continue
		case strings.HasPrefix(base, "fixture_lint"):
			continue
		}
		source, err := parser.ParseFile(fileSet, file, nil, 0)
		if err != nil {
			return nil, nil, err
		}
		sources = append(sources, source)
	}
	return sources, problems, nil
}
