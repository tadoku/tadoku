package e2e_test

import (
	"encoding/json"
	"fmt"
	"io/fs"
	"maps"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"reflect"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/jackc/pgx/v5"
	pg_query "github.com/pganalyze/pg_query_go/v6"
)

// copyWriter is a reviewed SQL statement that writes log_tags or contest_logs, or the owner, language, activity, tags
// or deletion of logs: the fields that contest_logs copies for the filtered boards and contest views. copyWriters is
// the write manifest of the leaderboard filters design, Phase 2; a new writer fails
// TestContestLogCopyWritersMatchTheManifest until it is listed there.
type copyWriter struct {
	// writes is the statement's kind and table, such as "update contest_logs".
	writes string
	// copies lists, sorted, the copied contest_logs columns that an insert or update of contest_logs sets.
	copies []string
	// guarded marks a contest_logs write limited to unfinished contests by contests.contest_end >=
	// earliest_unfinished_contest_end.
	guarded bool
	// exception names why a contest_logs insert or update may skip the guard or the copies. Empty for every other.
	exception string
	// how says how the contest_logs copies stay current after the statement.
	how string
	// provedBy names the TestContestLogCopiesStayCurrent case that runs the statement.
	provedBy string
}

var (
	ownerLanguageActivityTags = []string{"language_code", "log_activity_id", "tags", "user_id"}

	copyWriters = map[string]copyWriter{
		"CreateLog": {
			writes:   "insert logs",
			how:      "a new log has no contest rows; CreateContestLog copies it in the same transaction",
			provedBy: "create",
		},
		"UpdateLog": {
			writes:   "update logs",
			how:      "UpdateOngoingContestLog or UpdateOngoingContestLogs copies the log to running contests next",
			provedBy: "update",
		},
		"SoftDeleteLog": {
			writes:   "update logs",
			how:      "MarkOngoingContestLogsDeleted copies the deletion next; Delete refuses an ended contest's log",
			provedBy: "delete",
		},
		"FreezeUserContestHistory": {
			writes:   "update logs",
			how:      "clears the tags of logs kept in ended contests; ClearUserContestLogTags clears their copies",
			provedBy: "account_deletion",
		},
		"DeleteUserLogsOutsideContests": {
			writes:   "delete logs",
			how:      "deletes only logs without contest rows",
			provedBy: "account_deletion",
		},
		"InsertLogTag": {
			writes:   "insert log_tags",
			how:      "follows the log's tags, which CreateLog and UpdateLog write and the contest writes copy",
			provedBy: "update",
		},
		"DeleteLogTags": {
			writes:   "delete log_tags",
			how:      "followed by InsertLogTag with the log's new tags",
			provedBy: "update",
		},
		"DeleteUserLogTags": {
			writes:   "delete log_tags",
			how:      "follows FreezeUserContestHistory, which empties the logs' tags",
			provedBy: "account_deletion",
		},
		"CreateContestLog": {
			writes:    "insert contest_logs",
			copies:    ownerLanguageActivityTags,
			exception: "create and attach insert only for running registrations, which the log service checks first",
			how:       "copies the log it selects from",
			provedBy:  "create",
		},
		"UpdateOngoingContestLog": {
			writes:   "update contest_logs",
			copies:   ownerLanguageActivityTags,
			guarded:  true,
			how:      "copies the log on running contests only",
			provedBy: "update_scored",
		},
		"UpdateOngoingContestLogs": {
			writes:   "update contest_logs",
			copies:   ownerLanguageActivityTags,
			guarded:  true,
			how:      "copies the log on running contests only",
			provedBy: "update",
		},
		"MarkOngoingContestLogsDeleted": {
			writes:   "update contest_logs",
			copies:   []string{"log_deleted_at"},
			guarded:  true,
			how:      "copies the deletion on running contests only",
			provedBy: "delete",
		},
		"ClearUserContestLogTags": {
			writes:    "update contest_logs",
			copies:    []string{"tags"},
			exception: "account deletion clears the tags on ended contests too, and sets nothing else (decision 13)",
			how:       "empties the copied tags, as FreezeUserContestHistory empties the log's",
			provedBy:  "account_deletion",
		},
		"DetachContestLog": {
			writes:   "delete contest_logs",
			how:      "removes the row; a moderator may remove one from an ended contest (decision 15)",
			provedBy: "moderator_detach",
		},
		"DetachContestLogsForLanguages": {
			writes:   "delete contest_logs",
			how:      "removes the rows of a language dropped from a running registration",
			provedBy: "language_detach",
		},
		"DeleteUserContestLogsOutsideFinishedContests": {
			writes:   "delete contest_logs",
			how:      "removes rows of running contests and of deleted logs",
			provedBy: "account_deletion",
		},
	}
)

var (
	queryNamePattern = regexp.MustCompile(`--\s*name:\s*(\w+)`)
	copiedColumns    = []string{"language_code", "log_activity_id", "log_deleted_at", "tags", "user_id"}
	logCopySources   = []string{"deleted_at", "language_code", "log_activity_id", "tags", "user_id"}
)

// TestContestLogCopyWritersMatchTheManifest scans every query in sql/ and requires the statements that write the
// copied fields to equal copyWriters. Every insert or update of contest_logs must copy the owner, language, activity
// and tags, or only the deletion, under the contest_end guard, except a listed exception; account deletion's update
// must set nothing but tags.
func TestContestLogCopyWritersMatchTheManifest(t *testing.T) {
	t.Parallel()

	scanned := map[string]copyWriter{}
	setLists := map[string][]string{}
	err := filepath.WalkDir("../sql", func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || filepath.Ext(path) != ".sql" {
			return err
		}
		source, err := os.ReadFile(path)
		if err != nil {
			return err
		}
		for name, writer := range scanCopyWriters(t, path, string(source), setLists) {
			if _, duplicate := scanned[name]; duplicate {
				t.Errorf("%s writes the copied fields more than once; list each statement once", name)
			}
			scanned[name] = writer
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	if len(scanned) == 0 {
		t.Fatal("scanned no writers; is sql/ in the test's data?")
	}

	cases := map[string]bool{}
	for _, write := range contestLogCopyWrites {
		cases[write.name] = true
	}
	for _, name := range slices.Sorted(maps.Keys(copyWriters)) {
		want := copyWriters[name]
		got, found := scanned[name]
		switch {
		case !found:
			t.Errorf("%s is in the manifest but no query in sql/ writes the copied fields under that name", name)
		case got.writes != want.writes || !slices.Equal(got.copies, want.copies) || got.guarded != want.guarded:
			t.Errorf("%s: scanned %s copying %v, guarded %t; the manifest says %s copying %v, guarded %t",
				name, got.writes, got.copies, got.guarded, want.writes, want.copies, want.guarded)
		}
		if !cases[want.provedBy] {
			t.Errorf("%s: no TestContestLogCopiesStayCurrent case %q runs it", name, want.provedBy)
		}
		if want.how == "" {
			t.Errorf("%s: say how the contest_logs copies stay current", name)
		}
		if strings.HasSuffix(want.writes, " contest_logs") && !strings.HasPrefix(want.writes, "delete") &&
			want.exception == "" {
			copiesAll := slices.Equal(want.copies, ownerLanguageActivityTags)
			if !want.guarded || !(copiesAll || slices.Equal(want.copies, []string{"log_deleted_at"})) {
				t.Errorf(
					"%s must copy the owner, language, activity and tags, or the deletion, under the contest_end guard",
					name,
				)
			}
		}
	}
	for _, name := range slices.Sorted(maps.Keys(scanned)) {
		if _, listed := copyWriters[name]; !listed {
			t.Errorf("%s writes the copied fields (%s) but is not in copyWriters; add it with how its contest_logs "+
				"copies stay current", name, scanned[name].writes)
		}
	}
	if set := setLists["ClearUserContestLogTags"]; !slices.Equal(set, []string{"tags"}) {
		t.Errorf("account deletion's ClearUserContestLogTags sets %v; it may set only tags (decision 13)", set)
	}
}

// scanCopyWriters returns the statements in source that write the copied fields, keyed by sqlc query name, and records
// each contest_logs update's set list in setLists.
func scanCopyWriters(t *testing.T, path, source string, setLists map[string][]string) map[string]copyWriter {
	t.Helper()
	parsed, err := pg_query.ParseToJSON(source)
	if err != nil {
		t.Fatalf("parse %s: %v", path, err)
	}
	var tree struct {
		Stmts []struct {
			Stmt     map[string]any `json:"stmt"`
			Location int            `json:"stmt_location"`
			Len      int            `json:"stmt_len"`
		} `json:"stmts"`
	}
	if err := json.Unmarshal([]byte(parsed), &tree); err != nil {
		t.Fatal(err)
	}

	writers := map[string]copyWriter{}
	for _, stmt := range tree.Stmts {
		end := len(source)
		if stmt.Len > 0 {
			end = stmt.Location + stmt.Len
		}
		name := path
		if match := queryNamePattern.FindStringSubmatch(source[stmt.Location:end]); match != nil {
			name = match[1]
		}
		walkTree(stmt.Stmt, func(kind string, node map[string]any) {
			writer, set, ok := copyWrite(kind, node)
			if !ok {
				return
			}
			if _, duplicate := writers[name]; duplicate {
				t.Errorf("%s has several statements writing the copied fields; split it", name)
			}
			writers[name] = writer
			if writer.writes == "update contest_logs" {
				setLists[name] = set
			}
		})
	}
	return writers
}

// copyWrite describes node, a statement of kind such as UpdateStmt, if it writes the copied fields, with its set list.
func copyWrite(kind string, node map[string]any) (copyWriter, []string, bool) {
	verb, isWrite := map[string]string{
		"InsertStmt": "insert", "UpdateStmt": "update", "DeleteStmt": "delete", "MergeStmt": "merge",
	}[kind]
	if !isWrite {
		return copyWriter{}, nil, false
	}
	relation, _ := node["relation"].(map[string]any)
	if wrapped, ok := relation["RangeVar"].(map[string]any); ok {
		relation = wrapped
	}
	table, _ := relation["relname"].(string)

	var set []string
	for _, field := range []string{"cols", "targetList"} {
		targets, _ := node[field].([]any)
		for _, target := range targets {
			if resTarget, ok := target.(map[string]any)["ResTarget"].(map[string]any); ok {
				set = append(set, resTarget["name"].(string))
			}
		}
	}
	slices.Sort(set)

	switch {
	case table == "log_tags", table == "contest_logs":
	case table == "logs" && (verb != "update" || slices.ContainsFunc(set, func(column string) bool {
		return slices.Contains(logCopySources, column)
	})):
	default:
		return copyWriter{}, nil, false
	}

	writer := copyWriter{writes: verb + " " + table}
	if table == "contest_logs" && (verb == "insert" || verb == "update") {
		for _, column := range set {
			if slices.Contains(copiedColumns, column) {
				writer.copies = append(writer.copies, column)
			}
		}
		walkTree(node["whereClause"], func(kind string, expression map[string]any) {
			encoded, _ := json.Marshal(expression)
			writer.guarded = writer.guarded || kind == "A_Expr" &&
				strings.Contains(string(encoded), `"sval":"\u003e="`) &&
				strings.Contains(string(encoded), `"contest_end"`) &&
				strings.Contains(string(encoded), "earliest_unfinished_contest_end")
		})
	}
	return writer, set, true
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

const (
	copiesRunningContest = "f0000000-0000-4000-8000-0000000000d1"
	copiesEndedContest   = "f0000000-0000-4000-8000-0000000000d2"
	copiesUser2Log       = "d0000000-0000-4000-8000-0000000000d3"
	copiesUser2          = "44444444-4444-4444-8444-444444444444"
)

type copyRequest struct {
	as     member
	method string
	path   string
	body   string
}

var contestLogCopyWrites = []struct {
	name     string
	scoring  bool
	requests []copyRequest
	worker   bool
	ended    func([]map[string]any) []map[string]any
}{
	{name: "create", requests: []copyRequest{{as: user, method: http.MethodPost, path: "/immersion/logs",
		body: `{"registration_ids":["e0000000-0000-4000-8000-0000000000d1"],"language_code":"eng","activity_id":2,` +
			`"duration_seconds":300,"tags":[" Zine ","book"]}`}}},
	{name: "update", requests: []copyRequest{{as: user, method: http.MethodPut,
		path: "/immersion/logs/d0000000-0000-4000-8000-0000000000d1",
		body: `{"duration_seconds":900,"tags":["podcast","anime"]}`}}},
	{name: "update_scored", scoring: true, requests: []copyRequest{{as: user, method: http.MethodPut,
		path: "/immersion/logs/d0000000-0000-4000-8000-0000000000d1",
		body: `{"duration_seconds":900,"tags":["podcast","anime"]}`}}},
	{name: "attach", requests: []copyRequest{{as: user, method: http.MethodPut,
		path: "/immersion/logs/d0000000-0000-4000-8000-0000000000d4/contest-registrations",
		body: `{"registration_ids":["e0000000-0000-4000-8000-0000000000d1"]}`}}},
	{name: "detach", requests: []copyRequest{{as: user, method: http.MethodPut,
		path: "/immersion/logs/d0000000-0000-4000-8000-0000000000d1/contest-registrations",
		body: `{"registration_ids":[]}`}}},
	{name: "delete", requests: []copyRequest{{as: user, method: http.MethodDelete,
		path: "/immersion/logs/d0000000-0000-4000-8000-0000000000d2"}}},
	{name: "language_detach", requests: []copyRequest{{as: user, method: http.MethodPost,
		path: "/immersion/contests/" + copiesRunningContest + "/registration", body: `{"language_codes":["eng"]}`}}},
	{
		name: "moderator_detach",
		requests: []copyRequest{{as: admin, method: http.MethodPost,
			path: "/immersion/contests/" + copiesEndedContest + "/moderation/detach/" + copiesUser2Log,
			body: `{"reason":"duplicate"}`}},
		ended: func(rows []map[string]any) []map[string]any {
			return slices.DeleteFunc(rows, func(row map[string]any) bool { return row["log_id"] == copiesUser2Log })
		},
	},
	{
		name: "account_deletion",
		requests: []copyRequest{{
			as:     admin,
			method: http.MethodPost,
			path:   "/profile/users/" + copiesUser2 + "/account-deletion",
			body:   `{"email":"user2@example.test","reason":"Owner confirmed by email"}`,
		}},
		worker: true,
		ended: func(rows []map[string]any) []map[string]any {
			for _, row := range rows {
				if row["user_id"] == copiesUser2 {
					row["tags"] = []any{}
				}
			}
			return rows
		},
	},
}

// TestContestLogCopiesStayCurrent runs each write path against a running and an ended contest. Afterwards the drift
// query finds nothing, and the ended contest's rows are unchanged but for the write's marked exception. Each case of
// contestLogCopyWrites drives a manifest entry through the API on testdata/ContestLogCopies: Reader One's log in the
// running and the ended contest, their jpn log in the running one and their unattached log, and User Two's log in
// both. Its ended changes the ended contest's rows as the write may; nil means it must leave them byte for byte.
func TestContestLogCopiesStayCurrent(t *testing.T) {
	t.Parallel()
	drift, err := os.ReadFile("../sql/leaderboard/contest_logs_drift.sql")
	if err != nil {
		t.Fatal(err)
	}
	tokens, err := loadCast(nil)
	if err != nil {
		t.Fatal(err)
	}

	for _, write := range contestLogCopyWrites {
		t.Run(write.name, func(t *testing.T) {
			t.Parallel()
			s := newFixtureScenario(t)
			s.seedFixtures(t, map[string][]string{primaryRole: {"testdata/ContestLogCopies/setup.sql"}}, nil,
				[]string{filepath.Join(journeysDir, "relationships.json")})
			s.clock.Set(fixtureInstant)
			if rows := contestLogDrift(t, s, string(drift)); rows != "[]" {
				t.Fatalf("the fixture already drifts: %s", rows)
			}
			before := endedContestLogs(t, s)

			handler := api.handler
			if write.scoring {
				handler = scoringEnabledHandler
			}
			for _, sent := range write.requests {
				request := httptest.NewRequest(sent.method, sent.path, strings.NewReader(sent.body))
				request.Host = "api.test"
				request.Header.Set("Content-Type", "application/json")
				response := s.serveFixture(t, handler, request, tokens[sent.as])
				if response.Code >= 300 {
					t.Fatalf("%s %s = %d %s", sent.method, sent.path, response.Code, response.Body)
				}
			}
			if write.worker {
				s.workerStep(t, "")
			}

			if rows := contestLogDrift(t, s, string(drift)); rows != "[]" {
				t.Errorf("drift after %s: %s", write.name, rows)
			}
			want := before
			if write.ended != nil {
				want = write.ended(before)
			}
			if got := endedContestLogs(t, s); !reflect.DeepEqual(got, want) {
				gotJSON, _ := json.Marshal(got)
				wantJSON, _ := json.Marshal(want)
				t.Errorf("ended contest rows after %s:\n got %s\nwant %s", write.name, gotJSON, wantJSON)
			}
		})
	}
}

// endedContestLogs returns every column of the ended contest's rows, ordered by log.
func endedContestLogs(t *testing.T, s *fixtureScenario) []map[string]any {
	t.Helper()
	var rows []map[string]any
	query := fmt.Sprintf(`select to_jsonb(contest_logs) as row
		from contest_logs
		where contest_logs.contest_id = '%s'
		order by contest_logs.log_id`, copiesEndedContest)
	var wrapped []struct {
		Row map[string]any `json:"row"`
	}
	if err := json.Unmarshal([]byte(s.verifyRows(t, primaryRole, query)), &wrapped); err != nil {
		t.Fatal(err)
	}
	for _, row := range wrapped {
		rows = append(rows, row.Row)
	}
	return rows
}

// contestLogDrift runs the drift query in the primary tenant on the scenario's business day, and returns its rows.
func contestLogDrift(t *testing.T, s *fixtureScenario, drift string) string {
	t.Helper()
	var rows string
	err := pgx.BeginTxFunc(t.Context(), api.db.AppPool, pgx.TxOptions{AccessMode: pgx.ReadOnly}, func(tx pgx.Tx) error {
		if _, err := tx.Exec(t.Context(), `select set_config('tadoku.tenant', $1, true),
			set_config('tadoku.drift_as_of', $2, true)`,
			s.tenant(t, primaryRole).String(), s.clock.Now().UTC().Format("2006-01-02")); err != nil {
			return err
		}
		return tx.QueryRow(t.Context(), wrapVerifyQuery(drift)).Scan(&rows)
	})
	if err != nil {
		t.Fatalf("run the drift query: %v", err)
	}
	return rows
}
