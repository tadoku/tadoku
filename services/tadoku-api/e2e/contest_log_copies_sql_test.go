package e2e_test

import (
	"encoding/json"
	"strings"
)

// guardedByContestEnd reports whether where, as a whole, limits the write to unfinished contests: among its top-level
// and conditions are contest_logs.contest_id = contests.id and contests.contest_end >=
// earliest_unfinished_contest_end. A guard under or, not or a subquery doesn't count.
func guardedByContestEnd(where any) bool {
	var joined, bounded bool
	for _, condition := range conjuncts(where) {
		wrapped, _ := condition.(map[string]any)
		expression, ok := wrapped["A_Expr"].(map[string]any)
		if !ok || expression["kind"] != "AEXPR_OP" {
			continue
		}
		operator := operatorName(expression)
		left, right := columnName(expression["lexpr"]), columnName(expression["rexpr"])
		encoded, _ := json.Marshal(expression["rexpr"])
		switch {
		case operator == "=" && (left == "contest_logs.contest_id" && right == "contests.id" ||
			left == "contests.id" && right == "contest_logs.contest_id"):
			joined = true
		case operator == ">=" && left == "contests.contest_end" &&
			strings.Contains(string(encoded), `"earliest_unfinished_contest_end"`):
			bounded = true
		}
	}
	return joined && bounded
}

// conjuncts lists the top-level and conditions of a pg_query where clause.
func conjuncts(where any) []any {
	node, ok := where.(map[string]any)
	if !ok {
		return nil
	}
	expression, _ := node["BoolExpr"].(map[string]any)
	if expression == nil || expression["boolop"] != "AND_EXPR" {
		return []any{where}
	}
	var all []any
	for _, argument := range asList(expression["args"]) {
		all = append(all, conjuncts(argument)...)
	}
	return all
}

func operatorName(expression map[string]any) string {
	names := asList(expression["name"])
	if len(names) != 1 {
		return ""
	}
	name, _ := names[0].(map[string]any)["String"].(map[string]any)
	sval, _ := name["sval"].(string)
	return sval
}

// columnName returns a qualified column reference such as contests.id, or "" for anything else.
func columnName(node any) string {
	wrapped, _ := node.(map[string]any)
	reference, _ := wrapped["ColumnRef"].(map[string]any)
	var parts []string
	for _, field := range asList(reference["fields"]) {
		part, ok := field.(map[string]any)["String"].(map[string]any)
		if !ok {
			return ""
		}
		parts = append(parts, part["sval"].(string))
	}
	return strings.Join(parts, ".")
}

func asList(node any) []any {
	list, _ := node.([]any)
	return list
}

// walkTree calls visit with each node of a pg_query JSON tree that is wrapped in its kind, such as {"UpdateStmt": …}.
func walkTree(node any, visit func(kind string, node map[string]any)) {
	switch node := node.(type) {
	case map[string]any:
		for key, child := range node {
			if inner, ok := child.(map[string]any); ok && key != "" && key[0] >= 'A' && key[0] <= 'Z' {
				visit(key, inner)
			}
			walkTree(child, visit)
		}
	case []any:
		for _, child := range node {
			walkTree(child, visit)
		}
	}
}
