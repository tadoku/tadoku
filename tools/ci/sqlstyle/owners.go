package main

import (
	"encoding/json"
	"fmt"
	"maps"
	"os"
	"path/filepath"
	"regexp"
	"slices"
	"strings"

	pg_query "github.com/pganalyze/pg_query_go/v6"
	"go.yaml.in/yaml/v3"
)

type node = map[string]any

var jobLeaseFeatures = []string{"jobqueue"}

// readOwners reads owners.yaml and reports owners added to a table the base revision already lists.
func readOwners(root string, base []byte, add func(int, string, string)) (map[string][]string, error) {
	content, err := os.ReadFile(filepath.Join(root, ownersPath))
	if err != nil {
		return nil, err
	}
	owners, lines, err := parseOwners(content)
	if err != nil {
		return nil, fmt.Errorf("%s: %w", ownersPath, err)
	}
	if base != nil {
		before, _, err := parseOwners(base)
		if err != nil {
			return nil, fmt.Errorf("%s at the base revision: %w", ownersPath, err)
		}
		for table, list := range owners {
			previous, existed := before[table]
			for _, owner := range list {
				if existed && !slices.Contains(previous, owner) {
					message := fmt.Sprintf("%s gains owner %s; an existing table's owners only shrink", table, owner)
					add(lines[table], "owner-added", message)
				}
			}
		}
	}
	return owners, nil
}

func parseOwners(content []byte) (map[string][]string, map[string]int, error) {
	var doc yaml.Node
	if err := yaml.Unmarshal(content, &doc); err != nil {
		return nil, nil, err
	}
	owners, lines := map[string][]string{}, map[string]int{}
	if len(doc.Content) == 0 {
		return owners, lines, nil
	}
	mapping := doc.Content[0]
	for i := 0; i+1 < len(mapping.Content); i += 2 {
		key := mapping.Content[i]
		var list []string
		if err := mapping.Content[i+1].Decode(&list); err != nil || len(list) == 0 {
			return nil, nil, fmt.Errorf("line %d: %s needs a list of owners", key.Line, key.Value)
		}
		owners[key.Value], lines[key.Value] = list, key.Line
	}
	return owners, lines, nil
}

var (
	queryName          = regexp.MustCompile(`--\s*name:\s*(\w+)`)
	clockFunctions     = []string{"now", "clock_timestamp", "statement_timestamp", "transaction_timestamp", "timeofday"}
	untenanted         = []string{"tenants", "tenant_overrides", "languages"}
	ruleSetTables      = []string{"scoring_rule_sets", "scoring_rules"}
	pageTables         = []string{"pages", "pages_content"}
	seedIDColumns      = map[string]string{"users": "id", "accounts": "user_id"}
	transactionStarts  = []string{"TRANS_STMT_BEGIN", "TRANS_STMT_START", "TRANS_STMT_SAVEPOINT", "TRANS_STMT_RELEASE"}
	seedAccountMessage = "seed accounts are extra participants with an @example.invalid address and the " +
		"unusable password hash '!'; fixture accounts come from the fixture command"
)

type checker struct {
	kind, feature string
	owners        map[string][]string
	add           func(int, string, string)
}

// tenant records which settings scope the transaction's writes: a non-empty tadoku.tenant, or
// tadoku.all_tenants = 'on'.
type tenant struct{ one, all bool }

func (t tenant) set() bool           { return t.one || t.all }
func (t tenant) and(o tenant) tenant { return tenant{t.one && o.one, t.all && o.all} }

// checkStatements applies the parse-tree rules: table ownership and clock filters in
// queries, tenant and page-copy rules in migrations, account rules in seeds, and
// rule-set immutability in queries and migrations.
func checkStatements(kind, rel, sql string, owners map[string][]string, add func(int, string, string)) {
	feature := strings.SplitN(strings.TrimPrefix(rel, sqlDir), "/", 2)[0]
	c := &checker{kind, feature, owners, add}
	c.statements(sql, 0, "", tenant{})
}

// statements checks the statements of sql in order and returns the tenant state after them. At line 0 each
// statement reports at its own line under its query name; a body passes the line and name of its statement.
func (c *checker) statements(sql string, line int, name string, state tenant) tenant {
	var tree struct {
		Stmts []struct {
			Stmt     node
			Location int `json:"stmt_location"`
			Len      int `json:"stmt_len"`
		}
	}
	parsed, err := pg_query.ParseToJSON(sql)
	if err == nil {
		err = json.Unmarshal([]byte(parsed), &tree)
	}
	switch {
	case err != nil && line == 0:
		c.add(1, "parse", err.Error())
		return tenant{}
	case err != nil:
		c.add(line, "routine-body", fmt.Sprintf("%s has a body the check cannot parse: %v", name, err))
		return tenant{}
	}
	src := newSource(sql, 1)
	for _, raw := range tree.Stmts {
		text := sql[raw.Location:]
		if raw.Len > 0 {
			text = sql[raw.Location : raw.Location+raw.Len]
		}
		at, label := line, name
		if line == 0 {
			at = src.line(raw.Location + len(text) - len(strings.TrimLeft(stripComments(text), " \t\r\n")))
			label = "this statement"
			if m := queryName.FindStringSubmatch(text); m != nil {
				label = m[1]
			}
		}
		state = c.statement(raw.Stmt, text, at, label, state)
	}
	return state
}

// statement checks one statement against the tenant state before it and returns the state after it.
func (c *checker) statement(stmt node, text string, line int, name string, state tenant) tenant {
	kind, owners, add := c.kind, c.owners, c.add
	if do, ok := stmt["DoStmt"].(node); ok {
		state = c.routine(do, text, line, name, state)
	}
	if fn, ok := stmt["CreateFunctionStmt"].(node); ok {
		c.routine(fn, text, line, name, tenant{one: true})
	}
	ctes, locked := map[string]bool{}, map[string]bool{}
	walk(stmt, func(key string, n node) {
		if key == "CommonTableExpr" {
			ctes[str(n["ctename"])] = true
		}
		if key == "LockingClause" {
			for _, rel := range list(n["lockedRels"]) {
				rv, _ := rel["RangeVar"].(node)
				locked[str(rv["relname"])] = true
			}
		}
	})
	for cte := range ctes {
		if owners[cte] != nil {
			add(line, "table-owner", fmt.Sprintf("%s names a CTE %s, which hides the table %s; rename it",
				name, cte, cte))
		}
	}
	walk(stmt, func(key string, n node) {
		switch key {
		case "InsertStmt", "UpdateStmt", "DeleteStmt", "MergeStmt", "TruncateStmt":
			for _, table := range written(key, n) {
				if kind == "query" && !slices.Contains(owners[table], c.feature) {
					add(line, "table-owner", fmt.Sprintf("%s writes %s, owned by %s in %s; %s",
						name, table, ownerList(owners[table]), ownersPath, ownershipRules))
				}
				if slices.Contains(ruleSetTables, table) && changesRuleSet(key, n, table) {
					add(line, "published-rule-set", fmt.Sprintf("%s changes %s; published rule-set versions "+
						"are immutable: update or delete only scoring_rule_sets rows with status = 'draft'",
						name, table))
				}
				if kind == "migration" && slices.Contains(pageTables, table) {
					add(line, "page-copy", "page copy is edited in the admin CMS, never in a migration")
				}
				if kind == "migration" && !state.set() && !slices.Contains(untenanted, table) {
					add(line, "migration-tenant", fmt.Sprintf("%s writes %s; first set the intended tenant in "+
						"the same transaction with select set_config('tadoku.tenant', <key>, true), or "+
						"'tadoku.all_tenants' for every tenant", name, table))
				}
				if kind == "seed" && seedIDColumns[table] != "" && !seedWrite(key, n, table) {
					add(line, "seed-account", seedAccountMessage)
				}
			}
		case "RangeVar":
			table := str(n["relname"])
			if kind == "query" && unqualified(n) && !ctes[table] && !locked[table] && owners[table] == nil {
				message := fmt.Sprintf("%s uses %s, which has no owner in %s", name, table, ownersPath)
				add(line, "table-owner", message)
			}
		case "whereClause", "havingClause", "quals":
			if kind == "query" && !slices.Contains(jobLeaseFeatures, c.feature) && readsClock(n) {
				add(line, "clock", fmt.Sprintf("%s filters by the current time; bind bounds computed in Go "+
					"(domain/contestwindow for contest windows) instead", name))
			}
		}
	})
	if kind == "query" {
		for _, table := range mainTables(stmt, ctes) {
			if owners[table] != nil && !slices.Contains(owners[table], c.feature) {
				add(line, "table-owner", fmt.Sprintf("%s lists %s, owned by %s; join it to your own table or ask "+
					"its owner for the list (%s)", name, table, ownerList(owners[table]), ownershipRules))
			}
		}
	}
	return state.after(stmt)
}

// routine checks the body of a do block or function, PL/pgSQL statement by statement or SQL as statements,
// and returns the tenant state after it. A body in any other language fails closed.
func (c *checker) routine(n node, text string, line int, name string, state tenant) tenant {
	language, body := "plpgsql", ""
	for _, option := range append(list(n["args"]), list(n["options"])...) {
		def, _ := option["DefElem"].(node)
		arg, _ := def["arg"].(node)
		if items, ok := arg["List"].(node); ok && len(list(items["items"])) == 1 {
			arg = list(items["items"])[0]
		}
		switch str(def["defname"]) {
		case "language":
			language = sval(arg)
		case "as":
			body = sval(arg)
		}
	}
	switch {
	case language == "sql" && body != "":
		return c.statements(body, line, name, state)
	case language == "sql":
		return state
	case language == "plpgsql":
		var functions []struct {
			Function struct{ Action node } `json:"PLpgSQL_function"`
		}
		parsed, err := pg_query.ParsePlPgSqlToJSON(text)
		if err == nil {
			err = json.Unmarshal([]byte(parsed), &functions)
		}
		if err != nil || len(functions) != 1 {
			c.add(line, "routine-body", fmt.Sprintf("%s has a PL/pgSQL body the check cannot parse: %v", name, err))
			return tenant{}
		}
		return c.plpgsql([]node{functions[0].Function.Action}, line, name, state)
	}
	c.add(line, "routine-body", fmt.Sprintf("%s has a %s body, which the check cannot read; write it in sql "+
		"or plpgsql", name, language))
	return tenant{}
}

// plpgsql checks PL/pgSQL statements in order. The expressions of one statement see the state before it. A
// nested list (block, branch, loop or handler) may be skipped or repeated, so it runs twice and only what
// holds both before and after it carries on.
func (c *checker) plpgsql(stmts []node, line int, name string, state tenant) tenant {
	for _, s := range stmts {
		for kind, value := range s {
			n, _ := value.(node)
			if kind == "PLpgSQL_stmt_dynexecute" || kind == "PLpgSQL_stmt_dynfors" || n["dynquery"] != nil {
				c.add(line, "routine-body", name+" runs dynamic SQL, which the check cannot read; write the "+
					"statements out")
			}
			var exprs []node
			var nested [][]node
			collect(n, &exprs, &nested)
			next := state
			for i, expr := range exprs {
				after := c.expression(expr, line, name, state)
				if i == 0 {
					next = after
				} else {
					next = next.and(after)
				}
			}
			if kind == "PLpgSQL_stmt_commit" || kind == "PLpgSQL_stmt_rollback" {
				next = tenant{}
			}
			state = next
			for _, body := range nested {
				once := c.plpgsql(body, line, name, next)
				state = state.and(c.plpgsql(body, line, name, next.and(once)))
			}
		}
	}
	return state
}

// collect gathers the expressions and nested statement lists of a PL/pgSQL statement, without entering the
// lists.
func collect(value any, exprs *[]node, nested *[][]node) {
	switch value := value.(type) {
	case node:
		for key, child := range value {
			if expr, ok := child.(node); ok && key == "PLpgSQL_expr" {
				*exprs = append(*exprs, expr)
				continue
			}
			collect(child, exprs, nested)
		}
	case []any:
		if stmts := list(value); len(stmts) > 0 && slices.ContainsFunc(slices.Collect(maps.Keys(stmts[0])),
			func(key string) bool { return strings.HasPrefix(key, "PLpgSQL_stmt_") }) {
			*nested = append(*nested, stmts)
			return
		}
		for _, child := range value {
			collect(child, exprs, nested)
		}
	}
}

// expression checks the SQL of a PL/pgSQL expression: a statement, or a value or assignment read as a select.
func (c *checker) expression(expr node, line int, name string, state tenant) tenant {
	query := str(expr["query"])
	mode, _ := expr["parseMode"].(float64)
	if mode >= 3 {
		if i := strings.Index(query, ":="); i >= 0 {
			query = query[i+2:]
		} else {
			query = query[strings.Index(query, "=")+1:]
		}
	}
	if mode != 0 {
		query = "select " + query
	}
	return c.statements(query, line, name, state)
}

// after returns the tenant state once a statement has run: the latest value of each setting wins, and the
// end of the transaction clears both.
func (t tenant) after(stmt node) tenant {
	if tx, ok := stmt["TransactionStmt"].(node); ok && !slices.Contains(transactionStarts, str(tx["kind"])) {
		return tenant{}
	}
	if set, ok := stmt["VariableSetStmt"].(node); ok {
		args := list(set["args"])
		switch {
		case set["kind"] == "VAR_RESET_ALL":
			return tenant{}
		case !tenantSettings[str(set["name"])]:
			return t
		case set["kind"] != "VAR_SET_VALUE" || set["is_local"] != true || len(args) != 1:
			return t.with(str(set["name"]), false)
		}
		return t.with(str(set["name"]), scopes(str(set["name"]), constant(args[0]), true))
	}
	sel, _ := stmt["SelectStmt"].(node)
	walk(stmt, func(key string, call node) {
		args := list(call["args"])
		if key != "FuncCall" || funcName(call) != "set_config" || len(args) == 0 {
			return
		}
		setting := constant(args[0])
		if _, literal := args[0]["A_Const"]; literal && !tenantSettings[setting] {
			return
		}
		t = t.with(setting, bare(sel) && len(args) == 3 && local(args[2]) && scopes(setting, constant(args[1]),
			args[1]["A_Const"] != nil))
	})
	return t
}

var tenantSettings = map[string]bool{"tadoku.tenant": true, "tadoku.all_tenants": true}

// with returns the state after a setting changes; a setting the check cannot name clears both.
func (t tenant) with(setting string, scoped bool) tenant {
	switch setting {
	case "tadoku.tenant":
		t.one = scoped
	case "tadoku.all_tenants":
		t.all = scoped
	default:
		t = tenant{}
	}
	return t
}

// scopes reports whether a value of a tenant setting scopes writes: tadoku.all_tenants = 'on', or a
// tadoku.tenant that is not a known empty string.
func scopes(setting, value string, known bool) bool {
	if setting == "tadoku.all_tenants" {
		return value == "on"
	}
	return !(known && value == "")
}

// local reports whether a set_config is_local argument is the constant true.
func local(arg node) bool {
	c, _ := arg["A_Const"].(node)
	value, _ := c["boolval"].(node)
	return value["boolval"] == true
}

// written returns the tables a write statement changes.
func written(key string, n node) []string {
	if key == "TruncateStmt" {
		var tables []string
		for _, rel := range list(n["relations"]) {
			tables = append(tables, relname(rel["RangeVar"]))
		}
		return tables
	}
	return []string{relname(n["relation"])}
}

// changesRuleSet reports whether a write to a rule-set table changes existing rows outside a draft guard.
func changesRuleSet(key string, n node, table string) bool {
	where := n["whereClause"]
	switch key {
	case "InsertStmt":
		conflict, _ := n["onConflictClause"].(node)
		if conflict["action"] != "ONCONFLICT_UPDATE" {
			return false
		}
		where = conflict["whereClause"]
	case "MergeStmt", "TruncateStmt":
		return true
	}
	return table == "scoring_rules" || !draftOnly(where, target(n["relation"]))
}

// seedWrite reports whether a seed write to users or accounts only inserts new participants: a column
// list, no fixed id, no upsert, and for accounts an @example.invalid address and the unusable hash.
func seedWrite(key string, n node, table string) bool {
	conflict, _ := n["onConflictClause"].(node)
	if key != "InsertStmt" || len(list(n["cols"])) == 0 || conflict["action"] == "ONCONFLICT_UPDATE" {
		return false
	}
	return derivedIDs(n, seedIDColumns[table]) && (table != "accounts" || seedAccounts(n))
}

// readsClock reports whether an expression calls now() or reads current_date or a similar clock value.
func readsClock(expr node) bool {
	found := false
	walk(node{"expr": expr}, func(key string, n node) {
		op := str(n["op"])
		found = found || (key == "FuncCall" && slices.Contains(clockFunctions, funcName(n))) ||
			(key == "SQLValueFunction" && (strings.Contains(op, "TIME") || op == "SVFOP_CURRENT_DATE"))
	})
	return found
}

// mainTables returns the first table after from in every select that produces the statement's rows: the
// statement itself, its CTEs, set operations and derived tables. Subquery expressions filter or annotate the
// querying feature's rows, so like joins they may read other features' tables.
func mainTables(stmt node, ctes map[string]bool) []string {
	var found []string
	var visit func(n node)
	visit = func(n node) {
		for key, value := range n {
			body, _ := value.(node)
			if with, ok := body["withClause"].(node); ok {
				for _, cte := range list(with["ctes"]) {
					if expr, ok := cte["CommonTableExpr"].(node); ok {
						if query, ok := expr["ctequery"].(node); ok {
							visit(query)
						}
					}
				}
			}
			if sel, ok := body["selectStmt"].(node); ok && key == "InsertStmt" {
				visit(sel)
			}
			if key != "SelectStmt" {
				continue
			}
			for _, arm := range []string{"larg", "rarg"} {
				if sub, ok := body[arm].(node); ok {
					visit(node{"SelectStmt": sub})
				}
			}
			if from := list(body["fromClause"]); len(from) > 0 {
				item := from[0]
				for item["JoinExpr"] != nil {
					join, _ := item["JoinExpr"].(node)
					item, _ = join["larg"].(node)
				}
				if rv, ok := item["RangeVar"].(node); ok && !ctes[str(rv["relname"])] && unqualified(rv) {
					found = append(found, str(rv["relname"]))
				}
				if sub, ok := item["RangeSubselect"].(node); ok {
					if query, ok := sub["subquery"].(node); ok {
						visit(query)
					}
				}
			}
		}
	}
	visit(stmt)
	return found
}

// draftOnly reports whether a where clause has a top-level status = 'draft' condition on the updated table.
func draftOnly(where any, table string) bool {
	n, _ := where.(node)
	if b, ok := n["BoolExpr"].(node); ok && b["boolop"] == "AND_EXPR" {
		return slices.ContainsFunc(list(b["args"]), func(arg node) bool { return draftOnly(arg, table) })
	}
	e, ok := n["A_Expr"].(node)
	if !ok || e["kind"] != "AEXPR_OP" {
		return false
	}
	op := list(e["name"])
	if len(op) != 1 {
		return false
	}
	if s, _ := op[0]["String"].(node); str(s["sval"]) != "=" {
		return false
	}
	return (status(e["lexpr"], table) && constant(e["rexpr"]) == "draft") ||
		(status(e["rexpr"], table) && constant(e["lexpr"]) == "draft")
}

// status reports whether an expression is the status column, unqualified or qualified by the given table.
func status(value any, table string) bool {
	n, _ := value.(node)
	ref, _ := n["ColumnRef"].(node)
	var names []string
	for _, field := range list(ref["fields"]) {
		s, _ := field["String"].(node)
		names = append(names, str(s["sval"]))
	}
	return slices.Equal(names, []string{"status"}) || slices.Equal(names, []string{table, "status"})
}

// target returns the name a statement uses for its target table: the alias, or the table name.
func target(relation any) string {
	n, _ := relation.(node)
	alias, _ := n["alias"].(node)
	if name := str(alias["aliasname"]); name != "" {
		return name
	}
	return str(n["relname"])
}

// bare reports whether a select only computes its target list: no from, where or other clause.
func bare(sel node) bool {
	if sel == nil {
		return false
	}
	for key := range sel {
		if !slices.Contains([]string{"targetList", "limitOption", "op"}, key) {
			return false
		}
	}
	return true
}

func unqualified(rv node) bool {
	schema := str(rv["schemaname"])
	return schema == "" || schema == "public"
}

// seedAccounts reports whether every account row an insert writes has an
// @example.invalid address and the unusable password hash.
func seedAccounts(insert node) bool {
	columns, rows := insertRows(insert)
	email, hasEmail := columns["email"]
	hash, hasHash := columns["password_hash"]
	for _, row := range rows {
		if hasHash && (hash >= len(row) || constant(row[hash]) != "!") {
			return false
		}
		if !hasEmail {
			continue
		}
		if email >= len(row) {
			return false
		}
		invalid, other := false, false
		walk(node{"email": row[email]}, func(key string, n node) {
			if key != "A_Const" {
				return
			}
			value := constant(node{"A_Const": n})
			invalid = invalid || strings.HasSuffix(value, "@example.invalid")
			other = other || (strings.Contains(value, "@") && !strings.HasSuffix(value, "@example.invalid"))
		})
		if !invalid || other {
			return false
		}
	}
	return true
}

// insertRows returns the column positions of an insert and the values of each row it writes.
func insertRows(insert node) (map[string]int, [][]node) {
	columns := map[string]int{}
	for i, target := range list(insert["cols"]) {
		res, _ := target["ResTarget"].(node)
		columns[str(res["name"])] = i
	}
	selectStmt, _ := insert["selectStmt"].(node)
	body, _ := selectStmt["SelectStmt"].(node)
	return columns, selectRows(body)
}

// selectRows returns the values of each row a select writes, across the arms of a set operation.
func selectRows(body node) [][]node {
	var rows [][]node
	for _, arm := range []string{"larg", "rarg"} {
		if sub, ok := body[arm].(node); ok {
			rows = append(rows, selectRows(sub)...)
		}
	}
	for _, values := range list(body["valuesLists"]) {
		items, _ := values["List"].(node)
		rows = append(rows, list(items["items"]))
	}
	if targets := list(body["targetList"]); len(targets) > 0 {
		var row []node
		for _, target := range targets {
			res, _ := target["ResTarget"].(node)
			val, _ := res["val"].(node)
			row = append(row, val)
		}
		rows = append(rows, row)
	}
	return rows
}

// derivedIDs reports whether no row of an insert writes a constant into the given id column.
func derivedIDs(insert node, column string) bool {
	columns, rows := insertRows(insert)
	i, ok := columns[column]
	return !ok || !slices.ContainsFunc(rows, func(row []node) bool { return i < len(row) && constant(row[i]) != "" })
}

// tables returns the tables a statement references, or nil when it does not parse.
func tables(sql string) []string {
	parsed, err := pg_query.ParseToJSON(sql)
	if err != nil {
		return nil
	}
	var tree any
	if err := json.Unmarshal([]byte(parsed), &tree); err != nil {
		return nil
	}
	var found []string
	walk(tree, func(key string, n node) {
		if key == "RangeVar" || key == "relation" {
			found = append(found, str(n["relname"]))
		}
	})
	return found
}

func parses(sql string) bool {
	_, err := pg_query.Parse(sql)
	return err == nil && strings.TrimSpace(sql) != ""
}

func walk(value any, visit func(key string, n node)) {
	switch value := value.(type) {
	case node:
		for key, child := range value {
			if n, ok := child.(node); ok {
				visit(key, n)
			}
			walk(child, visit)
		}
	case []any:
		for _, child := range value {
			walk(child, visit)
		}
	}
}

func list(value any) []node {
	items, _ := value.([]any)
	var nodes []node
	for _, item := range items {
		if n, ok := item.(node); ok {
			nodes = append(nodes, n)
		}
	}
	return nodes
}

func str(value any) string {
	s, _ := value.(string)
	return s
}

func relname(value any) string {
	n, _ := value.(node)
	return str(n["relname"])
}

func funcName(call node) string {
	names := list(call["funcname"])
	if len(names) == 0 {
		return ""
	}
	s, _ := names[len(names)-1]["String"].(node)
	return str(s["sval"])
}

func sval(n node) string {
	s, _ := n["String"].(node)
	return str(s["sval"])
}

func constant(value any) string {
	n, _ := value.(node)
	if cast, ok := n["TypeCast"].(node); ok {
		return constant(cast["arg"])
	}
	c, _ := n["A_Const"].(node)
	s, _ := c["sval"].(node)
	return str(s["sval"])
}

func ownerList(owners []string) string {
	if len(owners) == 0 {
		return "no feature"
	}
	return strings.Join(owners, ", ")
}

var comments = regexp.MustCompile(`(?m)^\s*--.*$`)

// stripComments blanks line comments without moving offsets.
func stripComments(text string) string {
	return comments.ReplaceAllStringFunc(text, func(c string) string { return strings.Repeat(" ", len(c)) })
}
