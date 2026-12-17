package main

import (
	"errors"
	"flag"
	"fmt"
	"go/ast"
	"go/parser"
	gotoken "go/token"
	"io"
	"io/fs"
	"os"
	"os/exec"
	"path/filepath"
	"regexp"
	"slices"
	"sort"
	"strconv"
	"strings"
)

const (
	ownersPath     = "services/tadoku-api/sql/owners.yaml"
	sqlDir         = "services/tadoku-api/sql/"
	migrationsDir  = "services/tadoku-api/migrations/"
	ownershipRules = "the feature that owns a table writes it and lists it; other features join it or ask its owner"
)

const lastMigrationBeforeCheck = 78

type finding struct {
	path          string
	line          int
	rule, message string
}

func main() {
	base := flag.String("base", "", "git revision whose owners.yaml the change may only shrink")
	flag.Parse()
	root := os.Getenv("BUILD_WORKSPACE_DIRECTORY")
	if root == "" {
		root = "."
	}
	var baseOwners []byte
	if *base != "" {
		out, err := exec.Command("git", "-C", root, "show", *base+":"+ownersPath).Output()
		var exit *exec.ExitError
		switch {
		case err == nil:
			baseOwners = out
		case errors.As(err, &exit) && missingAtBase(string(exit.Stderr)):
		default:
			fmt.Fprintf(os.Stderr, "read %s at %s: %v\n", ownersPath, *base, err)
			os.Exit(2)
		}
	}
	if err := check(root, baseOwners, os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func missingAtBase(stderr string) bool {
	return strings.Contains(stderr, "does not exist in") || strings.Contains(stderr, "but not in")
}

func check(root string, baseOwners []byte, out io.Writer) error {
	var findings []finding
	seen := map[finding]bool{}
	adder := func(path string) func(int, string, string) {
		return func(line int, rule, message string) {
			f := finding{path, line, rule, message}
			if !seen[finding{path: path, line: line, rule: rule}] {
				seen[finding{path: path, line: line, rule: rule}] = true
				findings = append(findings, f)
			}
		}
	}
	owners, err := readOwners(root, baseOwners, adder(ownersPath))
	if err != nil {
		return err
	}
	files := 0
	err = filepath.WalkDir(root, func(name string, entry fs.DirEntry, err error) error {
		if err != nil {
			return err
		}
		rel := filepath.ToSlash(strings.TrimPrefix(name, root+string(filepath.Separator)))
		if entry.IsDir() {
			base := entry.Name()
			if base == "generated" || base == "node_modules" || strings.HasPrefix(base, "bazel-") ||
				(strings.HasPrefix(base, ".") && base != "." && base != ".dev") {
				return filepath.SkipDir
			}
			return nil
		}
		kind := classify(rel)
		if kind == "" {
			return nil
		}
		content, err := os.ReadFile(name)
		if err != nil {
			return err
		}
		files++
		add := adder(rel)
		if kind == "go" {
			return checkGo(rel, content, owners, add)
		}
		sql := string(content)
		if kind == "seed" {
			sql = psqlVariables(sql)
		}
		if err := styleFindings(newSource(sql, 1), add); err != nil {
			add(1, "parse", err.Error())
			return nil
		}
		checkStatements(kind, rel, sql, owners, add)
		return nil
	})
	if err != nil {
		return err
	}
	sort.Slice(findings, func(i, j int) bool {
		a, b := findings[i], findings[j]
		if a.path != b.path {
			return a.path < b.path
		}
		return a.line < b.line || (a.line == b.line && a.rule < b.rule)
	})
	for _, f := range findings {
		fmt.Fprintf(out, "%s:%d: %s: %s\n", f.path, f.line, f.rule, f.message)
	}
	fmt.Fprintf(out, "sqlstyle checked %d files and found %d problems\n", files, len(findings))
	if len(findings) > 0 {
		return fmt.Errorf("sqlstyle found %d violations", len(findings))
	}
	return nil
}

var migrationNumber = regexp.MustCompile(`^(\d+)_.*\.sql$`)

func classify(rel string) string {
	switch {
	case strings.HasPrefix(rel, sqlDir) && strings.HasSuffix(rel, ".sql") && strings.Count(rel[len(sqlDir):], "/") == 1:
		return "query"
	case strings.HasPrefix(rel, migrationsDir):
		if m := migrationNumber.FindStringSubmatch(rel[len(migrationsDir):]); m != nil {
			if n, _ := strconv.Atoi(m[1]); n > lastMigrationBeforeCheck {
				return "migration"
			}
		}
	case rel == ".dev/seed.sql" || (strings.HasPrefix(rel, "scripts/dev/seed/") && strings.HasSuffix(rel, ".sql")):
		return "seed"
	case strings.HasPrefix(rel, "services/") && strings.HasSuffix(rel, ".go"):
		return "go"
	}
	return ""
}

var (
	psqlVariable = regexp.MustCompile(`^:(?:'([A-Za-z_][A-Za-z0-9_]*)'|([A-Za-z_][A-Za-z0-9_]*))`)
	psqlCommand  = regexp.MustCompile(`(?m)^[ \t]*\\(\S*).*$`)
)

// psqlVariables makes a psql script parseable without moving any line: meta-commands
// become blank lines (\gset and \g end the statement) and :variables outside strings and comments become literals.
func psqlVariables(sql string) string {
	sql = psqlCommand.ReplaceAllStringFunc(sql, func(line string) string {
		if command := psqlCommand.FindStringSubmatch(line)[1]; command == "gset" || command == "g" {
			return ";"
		}
		return ""
	})
	var out strings.Builder
	quoted := false
	for i := 0; i < len(sql); i++ {
		if !quoted && strings.HasPrefix(sql[i:], "--") {
			end := strings.IndexByte(sql[i:], '\n')
			if end < 0 {
				end = len(sql) - i
			}
			out.WriteString(sql[i : i+end])
			i += end - 1
			continue
		}
		if m := psqlVariable.FindStringSubmatch(sql[i:]); !quoted && m != nil && (i == 0 || sql[i-1] != ':') {
			out.WriteString("'" + m[1] + m[2] + "'")
			i += len(m[0]) - 1
			continue
		}
		quoted = quoted != (sql[i] == '\'')
		out.WriteByte(sql[i])
	}
	return out.String()
}

var executorMethods = []string{"Exec", "Query", "QueryRow", "Queue"}

// checkGo checks SQL in Go: statements passed to a pgx executor method, and any string literal, constant or
// concatenation of them that parses as SQL naming an owned table.
func checkGo(rel string, content []byte, owners map[string][]string, add func(int, string, string)) error {
	fset := gotoken.NewFileSet()
	file, err := parser.ParseFile(fset, rel, content, parser.ParseComments)
	if err != nil {
		return err
	}
	if ast.IsGenerated(file) {
		return nil
	}
	lines := strings.Split(string(content), "\n")
	tableQueries := strings.HasPrefix(rel, "services/tadoku-api/") && !strings.HasSuffix(rel, "_test.go") &&
		!strings.Contains(rel, "/internal/testpostgres/")
	check := func(arg ast.Expr, lit *ast.BasicLit, sql string) {
		start := fset.Position(lit.Pos())
		_, concatenated := arg.(*ast.BinaryExpr)
		multiLine := fset.Position(arg.End()).Line > fset.Position(arg.Pos()).Line
		if (concatenated && multiLine) || (lit.Value[0] == '"' && strings.Contains(sql, "\n")) {
			add(start.Line, "go-raw-string", "write a multi-line statement as a multi-line raw string")
		}
		if lit.Value[0] == '`' && strings.Contains(sql, "\n") {
			line := lines[start.Line-1]
			indent := line[:len(line)-len(strings.TrimLeft(line, "\t "))]
			if strings.TrimSpace(line[:start.Column-1]) != "" {
				indent += "\t"
			}
			for i, l := range strings.Split(sql, "\n")[1:] {
				if strings.TrimSpace(l) != "" && strings.TrimSpace(l) != "`" && !strings.HasPrefix(l, indent) {
					add(start.Line+i+1, "go-indent",
						"indent each continuation line of a multi-line statement one tab past the line it starts on")
				}
			}
		}
		if err := styleFindings(newSource(sql, start.Line), add); err != nil {
			add(start.Line, "parse", err.Error())
		}
		if tableQueries && len(tables(sql)) > 0 {
			add(start.Line, "table-query", "query tables through sqlc in "+sqlDir+"<owner>/; "+ownershipRules)
		}
	}
	owned := func(table string) bool { return owners[table] != nil }
	ast.Inspect(file, func(n ast.Node) bool {
		switch n := n.(type) {
		case *ast.BasicLit, *ast.BinaryExpr:
			lit, sql := literal(n.(ast.Expr))
			if lit != nil && parses(sql) && slices.ContainsFunc(tables(sql), owned) {
				check(n.(ast.Expr), lit, sql)
				return false
			}
		case *ast.CallExpr:
			name := ""
			if sel, ok := n.Fun.(*ast.SelectorExpr); ok {
				name = sel.Sel.Name
			}
			position := 1
			if name == "Queue" {
				position = 0
			}
			if !slices.Contains(executorMethods, name) || len(n.Args) <= position {
				return true
			}
			if lit, sql := literal(n.Args[position]); lit != nil && parses(sql) {
				check(n.Args[position], lit, sql)
			}
		}
		return true
	})
	return nil
}

func literal(arg ast.Expr) (*ast.BasicLit, string) {
	switch arg := arg.(type) {
	case *ast.BasicLit:
		if sql, err := strconv.Unquote(arg.Value); arg.Kind == gotoken.STRING && err == nil {
			return arg, sql
		}
	case *ast.Ident:
		if value := initialValue(arg); value != nil {
			return literal(value)
		}
	case *ast.BinaryExpr:
		left, x := literal(arg.X)
		right, y := literal(arg.Y)
		if arg.Op == gotoken.ADD && left != nil && right != nil {
			return left, x + y
		}
	}
	return nil, ""
}

// initialValue returns the expression a constant or variable declared in the same file is initialized with.
func initialValue(id *ast.Ident) ast.Expr {
	if id.Obj == nil {
		return nil
	}
	var names []*ast.Ident
	var values []ast.Expr
	switch decl := id.Obj.Decl.(type) {
	case *ast.ValueSpec:
		names, values = decl.Names, decl.Values
	case *ast.AssignStmt:
		for _, lhs := range decl.Lhs {
			name, _ := lhs.(*ast.Ident)
			names = append(names, name)
		}
		values = decl.Rhs
	}
	for i, name := range names {
		if name != nil && name.Name == id.Name && len(values) == len(names) {
			return values[i]
		}
	}
	return nil
}
