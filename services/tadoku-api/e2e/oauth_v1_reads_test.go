package e2e_test

import (
	"strings"
	"testing"

	"github.com/google/uuid"
)

// TestOAuthV1Reads reads through Oathkeeper with access tokens: each read route acts only for the token's user, even
// when that user is an administrator, and answers only to the scopes its contract names.
func TestOAuthV1Reads(t *testing.T) {
	g := startOAuthGateway(t)
	reader, admin, other := g.user(true), g.user(true), g.user(true)
	g.relate("admins", admin)

	newer, older, deleted, others := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	_, err := api.db.Pool.Exec(t.Context(), `insert into logs (tenant, id, user_id, language_code, log_activity_id,
			unit_key, amount, modifier, duration_seconds, computed_score, description, eligible_official_leaderboard,
			created_at, updated_at, deleted_at)
		values
			($1, $2, $6, 'jpn', 1, 'pages', 4, null, 120, 4, 'newer', false, now(), now(), null),
			($1, $3, $6, 'jpn', 1, null, null, null, 600, 10, null, false, now() - interval '1 day', now(), null),
			($1, $4, $6, 'jpn', 1, 'pages', 2, 1, null, 2, 'deleted', false, now(), now(), now()),
			($1, $5, $7, 'jpn', 1, 'pages', 2, 1, null, 2, 'not mine', false, now(), now(), null)`,
		g.key.String(), newer, older, deleted, others, reader, other)
	if err != nil {
		t.Fatal(err)
	}

	read, write, profile := g.issue(reader, "logs:read"), g.issue(reader, "logs:write"), g.issue(reader, "profile:read")
	adminRead := g.issue(admin, "logs:read")
	get := func(name, path string, token string, want int, wantBody string) string {
		t.Helper()
		_, body := g.check(name, "GET", path, token, "", "", want, wantBody)
		return body
	}

	page := get("first page", "/api/v1/logs?page_size=1", bearer(read), 200, `"next_page_token":"1"`)
	if !strings.Contains(page, newer.String()) || !strings.Contains(page, `"amount":4`) ||
		!strings.Contains(page, `"unit":{"key":"pages","name":"Page"}`) {
		t.Errorf("first page %s, want the newer log with its unit", page)
	}
	last := get("second page", "/api/v1/logs?page_size=1&page_token=1", bearer(read), 200, `"next_page_token":""`)
	if !strings.Contains(last, older.String()) || !strings.Contains(last, `"unit":null`) {
		t.Errorf("second page %s, want the older, time-only log", last)
	}
	all := get("whole list", "/api/v1/logs", bearer(read), 200, newer.String())
	if strings.Contains(all, deleted.String()) || strings.Contains(all, others.String()) {
		t.Errorf("list %s holds a deleted or another user's log", all)
	}
	get("malformed page token", "/api/v1/logs?page_token=next", bearer(read), 400, `"invalid_request"`)

	detail := get("own log", "/api/v1/logs/"+newer.String(), bearer(read), 200, `"registrations":[]`)
	if !strings.Contains(detail, `"amount":4`) || !strings.Contains(detail, `"unit":{"key":"pages","name":"Page"}`) {
		t.Errorf("own log %s, want 4 pages", detail)
	}
	get("deleted log", "/api/v1/logs/"+deleted.String(), bearer(read), 404, `"not_found"`)
	get("another user's log", "/api/v1/logs/"+others.String(), bearer(read), 404, `"not_found"`)
	get("an administrator's token reads only its own logs", "/api/v1/logs/"+others.String(), bearer(adminRead), 404,
		`"not_found"`)
	adminList := get("an administrator's list", "/api/v1/logs", bearer(adminRead), 200, `"logs":[]`)
	if strings.Contains(adminList, others.String()) {
		t.Errorf("an administrator's token listed another user's log: %s", adminList)
	}

	export := get("json export", "/api/v1/logs/export?format=json", bearer(read), 200, older.String())
	if strings.Contains(export, others.String()) {
		t.Errorf("export %s holds another user's log", export)
	}
	csv := get("csv export", "/api/v1/logs/export?format=csv", bearer(read), 200, "id,created_at,language_code")
	if !strings.Contains(csv, newer.String()) {
		t.Errorf("csv export %q lacks the user's log", csv)
	}
	get("unknown export format", "/api/v1/logs/export?format=xml", bearer(read), 400, `"invalid_request"`)

	get("options for any token", "/api/v1/logs/options", bearer(profile), 200, `"input_type"`)
	get("registrations with logs:read", "/api/v1/contest-registrations", bearer(read), 200, `{"registrations":[]}`)
	get("registrations with logs:write", "/api/v1/contest-registrations", bearer(write), 200, `"registrations"`)
	get("registrations without a logs scope", "/api/v1/contest-registrations", bearer(profile), 403,
		`"insufficient_scope"`)
	get("logs without logs:read", "/api/v1/logs", bearer(write), 403, `"insufficient_scope"`)
	get("export without logs:read", "/api/v1/logs/export?format=json", bearer(profile), 403, `"insufficient_scope"`)
}
