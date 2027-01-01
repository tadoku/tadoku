package e2e_test

import (
	"encoding/json"
	"errors"
	"fmt"
	"reflect"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	valkeygo "github.com/valkey-io/valkey-go"
)

// TestOAuthV1Writes checks that, through Oathkeeper, a development token writes, changes and deletes its user's
// logs and records its app on what it creates, while revocation, scopes, bans, the oauth-apps flag, account deletion
// and the per-user budget of 60 log writes an hour across apps each refuse it.
func TestOAuthV1Writes(t *testing.T) {
	g := startOAuthGateway(t)
	writer, admin, other := g.user(true), g.user(true), g.user(true)
	banned, flagOff, leaving := g.user(true), g.user(false), g.user(true)
	g.relate("admins", admin)
	g.relate("banned", banned)

	others, ruleSet, contest, writerRegistration, otherRegistration := uuid.New(), uuid.New(), uuid.New(), uuid.New(),
		uuid.New()
	key := g.key.String()
	seed := func(statement string, arguments ...any) {
		t.Helper()
		if _, err := api.db.Pool.Exec(t.Context(), statement, append([]any{key}, arguments...)...); err != nil {
			t.Fatal(err)
		}
	}
	seed(`insert into logs (tenant, id, user_id, language_code, log_activity_id, unit_key, amount, modifier,
			computed_score, eligible_official_leaderboard, created_at, updated_at)
		values ($1, $2, $3, 'jpn', 1, 'pages', 2, 1, 2, false, now(), now())`, others, other)
	seed(`insert into scoring_rule_sets (tenant, id, scope, version, status, created_at, published_at)
		values ($1, $2, 'platform', 1, 'published', now(), now())`, ruleSet)
	seed(`insert into scoring_rules (tenant, id, rule_set_id, priority, stackable, activity_id, unit_key, tag,
			score_source, rate)
		values
			($1, gen_random_uuid(), $2, 10, false, 1, 'pages', null, 'amount', 2),
			($1, gen_random_uuid(), $2, 20, false, 1, null, 'novel', 'duration_minutes', 3)`, ruleSet)
	seed(`update platform_scoring_config set active_rule_set_id = $2 where tenant = $1`, ruleSet)
	today := time.Now().UTC()
	start, end := today.AddDate(0, 0, -1).Format(time.DateOnly), today.AddDate(0, 0, 7).Format(time.DateOnly)
	seed(`insert into contests (tenant, id, owner_user_id, owner_user_display_name, "private", contest_start,
			contest_end, registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
			created_at, updated_at)
		values ($1, $2, $3, 'Owner', false, $4, $5, $5, 'Gate contest',
			'{jpn}', '{1}', true, now(), now())`, contest, other, start, end)
	deletedContest := uuid.New()
	seed(`insert into contests (tenant, id, owner_user_id, owner_user_display_name, "private", contest_start,
			contest_end, registration_end, title, activity_type_id_allow_list, official,
			created_at, updated_at, deleted_at)
		values ($1, $2, $3, 'Owner', false, $4, $5, $5, 'Deleted contest', '{1}', false, now(), now(), now())`,
		deletedContest, other, start, end)
	contestRules := uuid.New()
	seed(`insert into scoring_rule_sets (tenant, id, scope, contest_id, version, status, mode, fallback_rule_set_id,
			created_at, published_at)
		values ($1, $2, 'contest', $3, 1, 'published', 'override', $4, now(), now())`, contestRules, contest, ruleSet)
	seed(`insert into scoring_rules (tenant, id, rule_set_id, priority, stackable, activity_id, tag, score_source, rate)
		values ($1, gen_random_uuid(), $2, 10, false, 1, 'novel', 'duration_minutes', 4)`, contestRules)
	seed(`update contests set scoring_rule_set_id = $2 where tenant = $1 and id = $3`, contestRules, contest)
	seed(`insert into contest_registrations (tenant, id, contest_id, user_id, language_codes)
		values
			($1, $2, $3, $4, '{jpn}'),
			($1, $5, $3, $6, '{jpn}'),
			($1, gen_random_uuid(), $7, $4, '{jpn}')`,
		writerRegistration, contest, writer, otherRegistration, other, deletedContest)

	write, otherAppWrite := g.issue(writer, "logs:write"), g.issue(writer, "logs:write")
	read := g.issue(writer, "logs:read")
	adminWrite := g.issue(admin, "logs:write")
	check := func(name, method, path string, token string, body string, want int, wantBody string) string {
		t.Helper()
		_, response := g.check(name, method, path, token, "", body, want, wantBody)
		return response
	}
	const newLog = `{"language_code":"jpn","activity_id":1,"amount":3,"unit_key":"pages","duration_seconds":600,
		"tags":["Novel"],"description":"Chapter one"}`
	sameJSON := func(name, got, want string) {
		t.Helper()
		var gotBody, wantBody map[string]any
		if err := json.Unmarshal([]byte(got), &gotBody); err != nil {
			t.Fatalf("%s answered %s: %v", name, got, err)
		}
		if err := json.Unmarshal([]byte(want), &wantBody); err != nil {
			t.Fatal(err)
		}
		if !reflect.DeepEqual(gotBody, wantBody) {
			t.Errorf("%s answered %s, want %s", name, got, want)
		}
	}
	budgetKey := "tenant:" + g.key.String() + ":oauth:user:" + writer.String() + ":log-writes"
	writes := func() string {
		t.Helper()
		client := leaderboardValkey.client
		count, err := client.Do(t.Context(), client.B().Get().Key(budgetKey).Build()).ToString()
		if errors.Is(err, valkeygo.Nil) {
			return "none"
		}
		if err != nil {
			t.Fatal(err)
		}
		return count
	}

	check("create without logs:write", "POST", "/api/v1/logs", bearer(read), newLog, 403, `"insufficient_scope"`)
	if got := writes(); got != "none" {
		t.Errorf("a refused scope spent the user's log writes: %s", got)
	}

	registrations := check("own ongoing registrations", "GET", "/api/v1/contest-registrations", bearer(write), "", 200,
		`"title":"Gate contest"`)
	sameJSON("own ongoing registrations", registrations, fmt.Sprintf(`{"registrations":[{
		"id":%q,"language_codes":["jpn"],"contest":{"id":%q,"title":"Gate contest","official":true,
		"start_date":%q,"end_date":%q,"activity_ids":[1]}}]}`, writerRegistration, contest, start, end))

	seed(`update users set updated_at = now() - interval '1 hour' where tenant = $1 and id = $2`, writer)
	withOthers := strings.TrimSuffix(newLog, "}") + `,"registration_ids":["` + otherRegistration.String() + `"]}`
	check("create in another user's registration", "POST", "/api/v1/logs", bearer(write), withOthers, 400,
		`"invalid_request"`)

	var created struct {
		ID uuid.UUID `json:"id"`
	}
	withContest := strings.TrimSuffix(newLog, "}") + `,"registration_ids":["` + writerRegistration.String() + `"]}`
	beforeCreate := time.Now().Add(-time.Second)
	body := check("create", "POST", "/api/v1/logs", bearer(write), withContest, 201, `"contest_title":"Gate contest"`)
	if err := json.Unmarshal([]byte(body), &created); err != nil || created.ID == uuid.Nil {
		t.Fatalf("created log %s: %v", body, err)
	}
	var appID uuid.UUID
	var createdAt time.Time
	err := api.db.Pool.QueryRow(t.Context(), `select app_id, created_at from logs where id = $1`, created.ID).
		Scan(&appID, &createdAt)
	if err != nil || appID != write.AppID {
		t.Errorf("created log app_id=%s err=%v, want the token's app %s", appID, err, write.AppID)
	}
	if createdAt.Before(beforeCreate) || createdAt.After(time.Now().Add(time.Second)) {
		t.Errorf("created_at=%s, want the time of the create request", createdAt)
	}
	wantLog := func(amount, seconds int, tag, description string) string {
		return fmt.Sprintf(`{"id":%q,"language":{"code":"jpn","name":"Japanese"},"activity":{"id":1,"name":"Reading"},
			"amount":%d,"unit":{"key":"pages","name":"Page"},"duration_seconds":%d,"tags":[%q],"description":%q,
			"score":%d,"registrations":[{"registration_id":%q,"contest_id":%q,"contest_title":"Gate contest"}],
			"created_at":%q}`,
			created.ID.String(), amount, seconds, tag, description, 2*amount, writerRegistration.String(),
			contest.String(), createdAt.UTC().Format(time.RFC3339Nano))
	}
	sameJSON("create", body, wantLog(3, 600, "novel", "Chapter one"))
	var displayName string
	err = api.db.Pool.QueryRow(t.Context(), `select display_name from users where id = $1`, writer).Scan(&displayName)
	if err != nil || displayName != "Token Reader" {
		t.Errorf("display name after a token write=%q err=%v, want it kept", displayName, err)
	}

	logPath := "/api/v1/logs/" + created.ID.String()
	body = check("created log with its contest", "GET", logPath, bearer(read), "", 200, writerRegistration.String())
	sameJSON("read after creating", body, wantLog(3, 600, "novel", "Chapter one"))
	body = check("update", "PUT", logPath, bearer(write), `{"language_code":"jpn","amount":5,"unit_key":"pages",
		"duration_seconds":900,"tags":["Reread"],"description":"Chapter two"}`, 200, `"amount":5`)
	sameJSON("update", body, wantLog(5, 900, "reread", "Chapter two"))
	preview := check("score preview", "POST", "/api/v1/logs/score-preview", bearer(write),
		`{"language_code":"jpn","activity_id":1,"duration_seconds":600,"tags":["novel"],
			"registration_ids":["`+writerRegistration.String()+`"]}`, 200, "")
	sameJSON("score preview", preview, fmt.Sprintf(`{"score":30,"registrations":[
		{"registration_id":%q,"contest_id":%q,"score":40}]}`, writerRegistration, contest))
	check("score preview with a null tag", "POST", "/api/v1/logs/score-preview", bearer(write),
		`{"language_code":"jpn","activity_id":1,"duration_seconds":600,"tags":["novel",null]}`,
		400, `"invalid_request"`)
	if got := writes(); got != "3" {
		t.Errorf("log writes after a refused create, a create, an update and two previews=%s, want 3", got)
	}
	check("change language while in a contest", "PUT", logPath, bearer(write),
		`{"language_code":"eng","amount":5,"unit_key":"pages","duration_seconds":900,"tags":["Reread"],
			"description":"Chapter two"}`, 400, `"invalid_request"`)
	check("choose no contests", "PUT", logPath+"/contest-registrations", bearer(write), `{"registration_ids":[]}`,
		200, `"registrations":[]`)
	body = check("choose a contest", "PUT", logPath+"/contest-registrations", bearer(write),
		`{"registration_ids":["`+writerRegistration.String()+`"]}`, 200, `"contest_title":"Gate contest"`)
	sameJSON("choose a contest", body, wantLog(5, 900, "reread", "Chapter two"))
	body = check("log back in its contest", "GET", logPath, bearer(read), "", 200, writerRegistration.String())
	sameJSON("read after choosing a contest", body, wantLog(5, 900, "reread", "Chapter two"))
	check("update from another app of the same user", "PUT", logPath, bearer(otherAppWrite),
		`{"duration_seconds":60,"tags":[]}`, 200, `"duration_seconds":60`)
	err = api.db.Pool.QueryRow(t.Context(), `select app_id from logs where id = $1`, created.ID).Scan(&appID)
	if err != nil || appID != write.AppID {
		t.Errorf("updated log app_id=%s err=%v, want the creating app %s", appID, err, write.AppID)
	}

	othersPath := "/api/v1/logs/" + others.String()
	for _, token := range []string{bearer(write), bearer(adminWrite)} {
		check("update another user's log", "PUT", othersPath, token, `{"duration_seconds":60,"tags":[]}`, 404,
			`"not_found"`)
		check("choose contests for another user's log", "PUT", othersPath+"/contest-registrations", token,
			`{"registration_ids":[]}`, 404, `"not_found"`)
		check("delete another user's log", "DELETE", othersPath, token, "", 404, `"not_found"`)
	}
	var deletedAt *time.Time
	err = api.db.Pool.QueryRow(t.Context(), `select deleted_at from logs where id = $1`, others).Scan(&deletedAt)
	if err != nil || deletedAt != nil {
		t.Errorf("another user's log deleted_at=%v err=%v, want untouched", deletedAt, err)
	}

	check("delete", "DELETE", logPath, bearer(write), "", 204, "")
	check("deleted log", "GET", logPath, bearer(read), "", 404, `"not_found"`)
	check("update a deleted log", "PUT", logPath, bearer(write), `{"duration_seconds":60,"tags":[]}`, 404,
		`"not_found"`)

	frozen, ended, endedContest, endedRegistration := uuid.New(), uuid.New(), uuid.New(), uuid.New()
	seed(`insert into logs (tenant, id, user_id, language_code, log_activity_id, unit_key, amount, modifier,
			computed_score, eligible_official_leaderboard, created_at, updated_at, frozen_at)
		values
			($1, $2, $4, 'jpn', 1, 'pages', 2, 1, 2, false, now(), now(), now()),
			($1, $3, $4, 'jpn', 1, 'pages', 2, 1, 2, false, now(), now(), null)`, frozen, ended, writer)
	seed(`insert into contests (tenant, id, owner_user_id, owner_user_display_name, "private", contest_start,
			contest_end, registration_end, title, language_code_allow_list, activity_type_id_allow_list, official,
			created_at, updated_at)
		values ($1, $2, $3, 'Owner', false, current_date - 60, current_date - 30, current_date - 60, 'Ended contest',
			'{jpn}', '{1}', false, now(), now())`, endedContest, other)
	seed(`insert into contest_registrations (tenant, id, contest_id, user_id, language_codes)
		values ($1, $2, $3, $4, '{jpn}')`, endedRegistration, endedContest, writer)
	seed(`insert into contest_logs (tenant, contest_id, log_id, unit_key, amount, modifier, computed_score,
			user_id, language_code, log_activity_id, tags, log_deleted_at, log_created_at)
		select logs.tenant, v.contest_id, logs.id, 'pages', 2, 1, 2,
			logs.user_id, logs.language_code, logs.log_activity_id, logs.tags, logs.deleted_at, logs.created_at
		from (values ($2::uuid, $3::uuid), ($4::uuid, $5::uuid)) as v (contest_id, log_id)
		inner join logs
			on logs.tenant = $1
			and logs.id = v.log_id`, endedContest, ended, contest, frozen)
	frozenPath := "/api/v1/logs/" + frozen.String()
	check("update a frozen log", "PUT", frozenPath, bearer(write), `{"amount":5,"unit_key":"pages","tags":[]}`, 409,
		`"conflict"`)
	check("choose contests for a frozen log", "PUT", frozenPath+"/contest-registrations", bearer(write),
		`{"registration_ids":[]}`, 409, `"conflict"`)
	check("delete a frozen log", "DELETE", frozenPath, bearer(write), "", 409, `"conflict"`)
	check("delete a log in an ended contest", "DELETE", "/api/v1/logs/"+ended.String(), bearer(write), "", 403,
		`"forbidden"`)
	withEnded := strings.TrimSuffix(newLog, "}") + `,"registration_ids":["` + endedRegistration.String() + `"]}`
	check("create in an ended contest's registration", "POST", "/api/v1/logs", bearer(write), withEnded, 400,
		`"invalid_request"`)
	var kept int
	err = api.db.Pool.QueryRow(t.Context(), `select count(*)
		from logs
		join contest_logs on log_id = logs.id
		where logs.id in ($1, $2)
			and deleted_at is null
			and logs.amount = 2`, frozen, ended).Scan(&kept)
	if err != nil || kept != 2 {
		t.Errorf("frozen and ended-contest logs left unchanged with their contests=%d err=%v, want 2", kept, err)
	}

	check("banned user's token", "POST", "/api/v1/logs", bearer(g.issue(banned, "logs:write")), newLog, 403, "")
	check("flag off for the token's user", "POST", "/api/v1/logs", bearer(g.issue(flagOff, "logs:write")), newLog,
		404, `"not_found"`)
	leavingToken := g.issue(leaving, "logs:write")
	_, err = api.db.Pool.Exec(t.Context(), `update users set deletion_locked_at = now() where id = $1`, leaving)
	if err != nil {
		t.Fatal(err)
	}
	check("account being deleted", "POST", "/api/v1/logs", bearer(leavingToken), newLog, 409,
		`"account_deletion_in_progress"`)

	err = leaderboardValkey.client.Do(t.Context(),
		leaderboardValkey.client.B().Set().Key(budgetKey).Value("60").Px(time.Hour).Build()).Error()
	if err != nil {
		t.Fatal(err)
	}
	limited, _ := g.check("61st log write in an hour", "POST", "/api/v1/logs", bearer(write), "", newLog, 429,
		`"rate_limited"`)
	if limited.Header.Get("Retry-After") == "" {
		t.Error("log write limit answered without Retry-After")
	}
	check("61st log write from another app", "POST", "/api/v1/logs", bearer(otherAppWrite), newLog, 429,
		`"rate_limited"`)
	check("reads stay open past the write budget", "GET", "/api/v1/logs", bearer(read), "", 200, `"logs"`)
	check("score previews stay open past the write budget", "POST", "/api/v1/logs/score-preview", bearer(write),
		`{"language_code":"jpn","activity_id":1,"amount":3,"unit_key":"pages","tags":[]}`, 200, `"score":6`)
	check("score preview without tags", "POST", "/api/v1/logs/score-preview", bearer(write),
		`{"language_code":"jpn","activity_id":1,"amount":3,"unit_key":"pages"}`, 400, `"invalid_request"`)
	check("score preview with null tags", "POST", "/api/v1/logs/score-preview", bearer(write),
		`{"language_code":"jpn","activity_id":1,"amount":3,"unit_key":"pages","tags":null}`, 400, `"invalid_request"`)

	check("settings with a token", "PATCH", "/api/internal/identity/settings/profile", bearer(write),
		`{"display_name":"Renamed"}`, 401, "")
	check("administration with an administrator's token", "GET", "/api/internal/profile/users", bearer(adminWrite), "",
		401, "")

	g.revoke(write)
	check("revoked token", "POST", "/api/v1/logs", bearer(write), newLog, 401, "")
	var count int
	err = api.db.Pool.QueryRow(t.Context(), `select count(*) from logs where app_id = $1`, write.AppID).Scan(&count)
	if err != nil || count != 1 {
		t.Errorf("logs attributed to the revoked app=%d err=%v, want only the one it created", count, err)
	}
}
