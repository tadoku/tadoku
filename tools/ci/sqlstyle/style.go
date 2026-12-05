package main

import (
	"fmt"
	"slices"
	"sort"
	"strings"

	pg_query "github.com/pganalyze/pg_query_go/v6"
)

// source is SQL text with the offset-to-line mapping of the file that holds it.
type source struct {
	sql       string
	firstLine int
	starts    []int
}

func newSource(sql string, firstLine int) *source {
	s := &source{sql: sql, firstLine: firstLine, starts: []int{0}}
	for i, c := range sql {
		if c == '\n' {
			s.starts = append(s.starts, i+1)
		}
	}
	return s
}

func (s *source) line(offset int) int {
	return s.firstLine + sort.Search(len(s.starts), func(i int) bool { return s.starts[i] > offset }) - 1
}

type token struct {
	start, end int
	text       string
	keyword    bool
	line       int
}

func (t token) is(words ...string) bool {
	return t.keyword && slices.Contains(words, t.text)
}

var (
	queryStarts    = []string{"select", "insert", "update", "delete", "with", "values"}
	clauseKeywords = []string{
		"select", "from", "where", "group", "having", "window", "order", "limit", "offset",
		"returning", "set", "values", "union", "intersect", "except",
	}
	joinModifiers = []string{"left", "right", "full", "inner", "outer", "cross", "natural"}
)

// styleFindings checks keyword case and layout, token by token, for every statement in s.
func styleFindings(s *source, add func(line int, rule, message string)) error {
	scanned, err := pg_query.Scan(s.sql)
	if err != nil {
		return err
	}
	var statement []token
	for _, raw := range scanned.GetTokens() {
		kind := raw.GetToken()
		if kind == pg_query.Token_SQL_COMMENT || kind == pg_query.Token_C_COMMENT {
			continue
		}
		t := token{start: int(raw.GetStart()), end: int(raw.GetEnd())}
		t.text, t.line = s.sql[t.start:t.end], s.line(t.start)
		if raw.GetKeywordKind() != pg_query.KeywordKind_NO_KEYWORD {
			t.keyword = true
			if t.text != strings.ToLower(t.text) {
				add(t.line, "keyword-case", "write SQL keywords in lowercase")
			}
			t.text = strings.ToLower(t.text)
		}
		if t.text == "," {
			after := s.sql[t.end:] + "\n"
			spaceBefore := t.start > 0 && strings.ContainsAny(s.sql[t.start-1:t.start], " \t\n")
			oneSpaceAfter := after[0] == ' ' && !strings.ContainsAny(after[1:2], " \t\n")
			if spaceBefore || !(after[0] == '\n' || after[0] == '\r' || oneSpaceAfter) {
				add(t.line, "comma-space", `separate list items with ", "`)
			}
		}
		if t.text == ";" {
			layout(statement, add)
			statement = nil
			continue
		}
		statement = append(statement, t)
	}
	layout(statement, add)
	return nil
}

type scope struct {
	query, multiLine bool
	clause           string
	between, cases   int
	rows             [][]int
}

// layout applies the multi-line rules: clauses and conditions start lines, case
// branches and insert rows each get their own line.
func layout(tokens []token, add func(int, string, string)) {
	if len(tokens) == 0 {
		return
	}
	first := func(i int) bool {
		j := i
		for j > 0 && tokens[j-1].line == tokens[i].line && tokens[j-1].text == ")" {
			j--
		}
		return j == 0 || tokens[j-1].line != tokens[i].line
	}
	closing := make([]int, len(tokens))
	var open []int
	for i, t := range tokens {
		switch t.text {
		case "(", "[":
			open = append(open, i)
		case ")", "]":
			if len(open) > 0 {
				closing[open[len(open)-1]] = i
				open = open[:len(open)-1]
			}
		}
	}
	dml := tokens[0].is(queryStarts...)
	stack := []*scope{{query: dml, multiLine: tokens[0].line != tokens[len(tokens)-1].line}}
	var cases [][]int
	for i, t := range tokens {
		sc := stack[len(stack)-1]
		switch {
		case t.text == "(" || t.text == "[":
			end := closing[i]
			if sc.clause == "values" && t.text == "(" {
				checkRow(tokens, i, end, sc, first, add)
			}
			next := i + 1
			stack = append(stack, &scope{
				query:     dml && next < len(tokens) && tokens[next].is(queryStarts...),
				multiLine: end > next && tokens[end-1].line != tokens[next].line,
			})
			continue
		case t.text == ")" || t.text == "]":
			if len(stack) > 1 {
				stack = stack[:len(stack)-1]
			}
			continue
		case t.is("case"):
			cases = append(cases, []int{t.line})
			sc.cases++
		case t.is("when", "else", "end") && len(cases) > 0:
			top := &cases[len(cases)-1]
			if slices.Contains(*top, t.line) {
				add(t.line, "case-line", "write case, each when ... then, else and end on their own lines")
			}
			*top = append(*top, t.line)
			if t.is("end") {
				cases = cases[:len(cases)-1]
				sc.cases--
			}
		}
		if !sc.query {
			continue
		}
		scopeStart := i == 0 || tokens[i-1].text == "("
		if t.is(clauseKeywords...) && !scopeStart && sc.cases == 0 && clauseStart(tokens, i) {
			sc.clause = t.text
			if sc.multiLine && !first(i) {
				add(t.line, "clause-line", "a multi-line statement puts each clause on its own line")
			}
		}
		if t.is("on") && sc.cases == 0 {
			clause := "on conflict or distinct on"
			if sc.clause == "join" {
				clause = "on"
			}
			sc.clause = clause
		}
		if t.is("join") {
			sc.clause = "join"
			j := i
			for j > 0 && tokens[j-1].is(joinModifiers...) {
				j--
			}
			if sc.multiLine && !first(j) {
				add(t.line, "clause-line", "a multi-line statement puts each join on its own line")
			}
		}
		if (sc.clause == "where" || sc.clause == "having" || sc.clause == "on") && sc.cases == 0 {
			switch {
			case t.is("between"):
				sc.between++
			case t.is("and") && sc.between > 0:
				sc.between--
			case t.is("and", "or") && sc.multiLine && !first(i):
				add(t.line, "condition-line", fmt.Sprintf("a multi-line %s puts one condition per line, "+
					"with and or or leading", sc.clause))
			}
		}
	}
}

// clauseStart reports whether keyword i starts a clause rather than being part of another construct.
func clauseStart(tokens []token, i int) bool {
	prev := token{}
	if i > 0 {
		prev = tokens[i-1]
	}
	switch tokens[i].text {
	case "from":
		return !prev.is("delete", "distinct")
	case "group", "order":
		return i+1 < len(tokens) && tokens[i+1].is("by")
	case "set":
		return !prev.is("update") || i < 2 || !tokens[i-2].is("do")
	case "select":
		return !prev.is("all", "distinct", "union", "intersect", "except")
	}
	return true
}

// checkRow checks one values tuple: each row after the first starts a line and
// every row wraps before the same items.
func checkRow(tokens []token, open, close int, sc *scope, first func(int) bool, add func(int, string, string)) {
	if len(sc.rows) > 0 && !first(open) {
		add(tokens[open].line, "row-line", "an insert with several rows puts one row per line")
	}
	var wraps []int
	item, depth := 0, 0
	for i := open + 1; i < close; i++ {
		switch tokens[i].text {
		case "(", "[":
			depth++
		case ")", "]":
			depth--
		case ",":
			if depth == 0 {
				item++
				if i+1 < close && first(i+1) {
					wraps = append(wraps, item)
				}
			}
		}
	}
	if len(sc.rows) > 0 && !slices.Equal(sc.rows[0], wraps) {
		add(tokens[open].line, "row-wrap", "wrap every row before the same items so the rows read as a table")
	}
	sc.rows = append(sc.rows, wraps)
}
