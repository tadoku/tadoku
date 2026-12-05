package main

import (
	"encoding/json"
	"fmt"
	"maps"
	"reflect"
	"slices"
	"strings"

	pg_query "github.com/pganalyze/pg_query_go/v6"
)

// tenant records which settings scope the transaction's writes: a non-empty tadoku.tenant, or
// tadoku.all_tenants = 'on'.
type tenant struct{ one, all bool }

func (t tenant) set() bool           { return t.one || t.all }
func (t tenant) and(o tenant) tenant { return tenant{t.one && o.one, t.all && o.all} }

// routine checks the body of a do block or function, PL/pgSQL statement by statement or SQL as statements,
// and returns the tenant state after it. A body in any other language fails closed. A function with a
// standard SQL body (begin atomic or return) has no as string; the statement walk checks that body.
func (c *checker) routine(n node, text string, line int, name string, state tenant) tenant {
	language, body := "", ""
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
	if language == "" && body == "" {
		language = "sql"
	} else if language == "" {
		language = "plpgsql"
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
	direct := targets(stmt)
	walk(stmt, func(key string, call node) {
		args := list(call["args"])
		if key != "FuncCall" || funcName(call) != "set_config" || len(args) == 0 {
			return
		}
		setting := strings.ToLower(constant(args[0]))
		if _, literal := args[0]["A_Const"]; literal && !tenantSettings[setting] {
			return
		}
		always := slices.ContainsFunc(direct, func(d node) bool {
			return reflect.ValueOf(d).Pointer() == reflect.ValueOf(call).Pointer()
		})
		t = t.with(setting, always && len(args) == 3 && local(args[2]) && !calls(args[1]) &&
			scopes(setting, constant(args[1]), isConstant(args[1])))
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

// calls reports whether a value calls a function or runs a subquery, either of which may return no row and
// skip the set_config.
func calls(value node) bool {
	found := false
	walk(value, func(key string, _ node) { found = found || key == "FuncCall" || key == "SubLink" })
	return found
}

// isConstant reports whether a value is a constant, possibly cast.
func isConstant(value node) bool {
	if cast, ok := value["TypeCast"].(node); ok {
		arg, _ := cast["arg"].(node)
		return isConstant(arg)
	}
	return value["A_Const"] != nil
}

// local reports whether a set_config is_local argument is the constant true.
func local(arg node) bool {
	c, _ := arg["A_Const"].(node)
	value, _ := c["boolval"].(node)
	return value["boolval"] == true
}

// targets returns the function calls that a statement always runs: the direct targets of a select with no
// from, where or other clause. A call nested in another expression, such as a coalesce fallback, may not run.
func targets(stmt node) []node {
	sel, _ := stmt["SelectStmt"].(node)
	if sel == nil {
		return nil
	}
	for key := range sel {
		if !slices.Contains([]string{"targetList", "limitOption", "op"}, key) {
			return nil
		}
	}
	var calls []node
	for _, target := range list(sel["targetList"]) {
		res, _ := target["ResTarget"].(node)
		val, _ := res["val"].(node)
		if call, ok := val["FuncCall"].(node); ok {
			calls = append(calls, call)
		}
	}
	return calls
}
