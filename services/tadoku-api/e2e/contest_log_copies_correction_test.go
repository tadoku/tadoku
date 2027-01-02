package e2e_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
)

func TestModerationCorrection(t *testing.T) {
	t.Parallel()
	const participant = "11111111-1111-4111-8111-111111111111"
	const other = "44444444-4444-4444-8444-444444444444"
	const contests = "/immersion/admin/contests/"
	const logs = "/moderation/participants/" + participant + "/logs"
	const selected = contests + "f0000000-0000-4000-8000-000000000002" + logs
	const second = contests + "f0000000-0000-4000-8000-000000000001" + logs
	const entry = selected + "/d0000000-0000-4000-8000-000000000002"
	const tracking = `"amount":10,"unit_key":"pages","tags":[" Bonus "]`
	s := newFixtureScenario(t)
	s.seed(t, primaryRole, tenantSeed{
		relationships: []string{"testdata/ScenarioIsolation/relationships.json"},
		finalize: []string{
			"testdata/ModerationContestList/finalize.sql",
			"testdata/ModerationParticipantList/finalize.sql",
		},
	})

	send := moderationRequests(t, s)
	impl := implementation{name: "tadoku-api", handler: api.handler}
	s.useIDs(impl.uuidReader())
	send(admin, http.MethodPut, entry, "{}", http.StatusNotFound)
	accounts := append(moderationAccounts(t, "testdata/ModerationContestList"), other)
	if err := flipt.Grant(s.tenant(t, primaryRole).Key(), featureflags.ContestModeration, accounts...); err != nil {
		t.Fatal(err)
	}
	s.checkCase(t, "testdata/ModerationLogCorrection/401_guest", http.StatusUnauthorized, impl)

	unchanged := func() string {
		original := send(user, http.MethodGet, entry+"/original", "", http.StatusOK)
		return original + send(user, http.MethodGet, second, "", http.StatusOK)
	}
	before := unchanged()
	checkRead := func(path, directory string) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, path, nil)
		got := s.serve(t, primaryRole, user, req)
		checkRecordedHTTPGolden(t, req, got, "testdata/"+directory, http.StatusOK, *updateGoldens, s.normalize)
	}
	const page = selected + "?page_size=1"
	const body = "{" + tracking + `,"description":"Contest note",` +
		`"revision":"b37950f00ae09f253f69acdd50045d2d64a23fbafc0961e085a9694514f5b8c7"}`
	send(user2, http.MethodPut, entry, body, http.StatusNotFound)
	send(admin, http.MethodPut, strings.Replace(entry, participant, other, 1), body, http.StatusNotFound)
	send(user, http.MethodPut, entry, strings.Replace(body, `[" Bonus "]`, `[null]`, 1), http.StatusBadRequest)
	send(user, http.MethodPut, entry, strings.Replace(body, `"amount":10`, `"amount":20`, 1), http.StatusConflict)
	send(user, http.MethodPut, entry, body, http.StatusNoContent)
	send(admin, http.MethodPut, entry, body, http.StatusConflict)

	checkRead(page, "ModerationParticipantLogs/200_corrected_amount")
	const provenance = `select score_rates
		from contest_logs
		where contest_id = 'f0000000-0000-4000-8000-000000000002'
		  and log_id = 'd0000000-0000-4000-8000-000000000002'`
	if got := s.verifyQuery(t, provenance); got != `[{"score_rates":[3]}]` {
		t.Fatalf("contest scoring provenance: %s", got)
	}

	const duration = `{"duration_seconds":150,"tags":[],"revision":"`
	const clear = duration + "d8576401b568899aa620f6006e267d788bcc1761467db5d0a515ae56d35dc68b" + `"}`
	const unchangedDuration = duration + "a330b57fa469cd4bc5a1cffaa1a95e9c57e6660fd7feb7a83ea12cc865e1a949" + `"}`
	send(admin, http.MethodPut, entry, clear, http.StatusNoContent)
	send(admin, http.MethodPut, entry, unchangedDuration, http.StatusNoContent)
	checkRead(page, "ModerationParticipantLogs/200_corrected_duration")
	if before != unchanged() {
		t.Fatal("correction changed the profile or the other contest")
	}
	s.clock.Set(fixtureInstant.AddDate(0, 1, 0))
	send(admin, http.MethodPut, entry, body, http.StatusForbidden)

	const feed = "/immersion/contests/f0000000-0000-4000-8000-000000000002/events"
	checkRead(feed, "ImmersionContestListEvents/200_corrections")

	const audits = `select count(distinct a.user_id) as actors, count(*) as changes
		from moderation_audit_log a
		where a.action = 'correct_log'
		  and a.target_user_id = '11111111-1111-4111-8111-111111111111'
		  and a.metadata ->> 'contest_id' = 'f0000000-0000-4000-8000-000000000002'
		  and a.metadata ->> 'log_id' = 'd0000000-0000-4000-8000-000000000002'
		  and a.metadata::text not like '%Contest note%'
		  and a.description = ''`
	if got := s.verifyQuery(t, audits); got != `[{"actors":2,"changes":2}]` {
		t.Fatalf("expected one audit per change: %s", got)
	}
}

func TestModerationCorrectionAuditFields(t *testing.T) {
	t.Parallel()
	const contestID = "f0000000-0000-4000-8000-000000000001"
	const participant = "11111111-1111-4111-8111-111111111111"
	const logID = "d0000000-0000-4000-8000-000000000002"
	const entry = "/immersion/admin/contests/" + contestID +
		"/moderation/participants/" + participant + "/logs/" + logID

	s := newFixtureScenario(t)
	s.seed(t, primaryRole, tenantSeed{
		relationships: []string{"testdata/ScenarioIsolation/relationships.json"},
		finalize: []string{
			"testdata/ModerationContestList/finalize.sql",
			"testdata/ModerationParticipantList/finalize.sql",
		},
	})
	accounts := moderationAccounts(t, "testdata/ModerationContestList")
	if err := flipt.Grant(s.tenant(t, primaryRole).Key(), featureflags.ContestModeration, accounts...); err != nil {
		t.Fatal(err)
	}

	send := moderationRequests(t, s)
	now := fixtureInstant
	save := func(previewBody string, description *string) {
		t.Helper()
		now = now.Add(time.Second)
		s.clock.Set(now)
		raw := send(admin, http.MethodPost, entry+"/score-preview", previewBody, http.StatusOK)
		var preview struct {
			Revision string `json:"revision"`
		}
		if err := json.Unmarshal([]byte(raw), &preview); err != nil || preview.Revision == "" {
			t.Fatalf("decode score preview %s: %v", raw, err)
		}
		payload := strings.TrimSuffix(previewBody, "}") + `,"revision":"` + preview.Revision + `"`
		if description != nil {
			encoded, err := json.Marshal(*description)
			if err != nil {
				t.Fatal(err)
			}
			payload += `,"description":` + string(encoded)
		}
		send(admin, http.MethodPut, entry, payload+"}", http.StatusNoContent)
	}

	initialDesc := "Current profile note"
	updatedDesc := "Private correction note"

	save(`{"duration_seconds":600,"tags":[]}`, &initialDesc)
	save(`{"duration_seconds":600,"tags":[" PrivateTag "]}`, &initialDesc)
	save(`{"duration_seconds":600,"tags":["privatetag"]}`, &updatedDesc)
	save(`{"duration_seconds":600,"tags":["privatetag"]}`, &updatedDesc)

	save(`{"duration_seconds":300,"tags":["privatetag"]}`, &updatedDesc)
	save(`{"amount":10,"unit_key":"pages","tags":["privatetag"]}`, &updatedDesc)
	save(`{"amount":12,"unit_key":"pages","tags":["privatetag"]}`, &updatedDesc)
	save(`{"amount":12,"unit_key":"sentences","tags":["privatetag"]}`, &updatedDesc)
	save(`{"amount":12,"unit_key":"sentences","tags":[]}`, nil)

	const query = `select
			array_to_string(array(select jsonb_array_elements_text(metadata -> 'changed_fields')), ',') as fields,
			(metadata ->> 'previous_score')::numeric = (metadata ->> 'score')::numeric as same_score
		from moderation_audit_log
		where action = 'correct_log'
		  and target_user_id = '11111111-1111-4111-8111-111111111111'
		  and metadata ->> 'contest_id' = 'f0000000-0000-4000-8000-000000000001'
		  and metadata ->> 'log_id' = 'd0000000-0000-4000-8000-000000000002'
		  and jsonb_typeof(metadata -> 'changed_fields') = 'array'
		  and lower(metadata::text) not like '%privatetag%'
		  and metadata::text not like '%Private correction note%'
		  and metadata::text not like '%Current profile note%'
		  and description = ''
		order by created_at, id`
	type auditRow struct {
		Fields    string `json:"fields"`
		SameScore bool   `json:"same_score"`
	}
	var got []auditRow
	raw := s.verifyQuery(t, query)
	if err := json.Unmarshal([]byte(raw), &got); err != nil {
		t.Fatalf("decode audit rows %s: %v", raw, err)
	}
	want := []auditRow{
		{Fields: "", SameScore: false},
		{Fields: "tags", SameScore: true},
		{Fields: "description", SameScore: true},
		{Fields: "duration", SameScore: false},
		{Fields: "amount,unit,duration", SameScore: false},
		{Fields: "amount", SameScore: false},
		{Fields: "unit", SameScore: false},
		{Fields: "tags,description", SameScore: true},
	}
	if !slices.Equal(got, want) {
		t.Fatalf("correction audit fields = %+v, want %+v", got, want)
	}
	const countQuery = `select count(*) as total from moderation_audit_log where action = 'correct_log'`
	if count := s.verifyQuery(t, countQuery); count != `[{"total":8}]` {
		t.Fatalf("total correction audit rows = %s, want 8", count)
	}
}

func correctRunningCopy(t *testing.T, s *fixtureScenario) {
	t.Helper()
	grantAdminModeration(t, s)
	const path = "/immersion/admin/contests/" + copiesRunningContest + "/moderation/participants/" +
		"11111111-1111-4111-8111-111111111111/logs/d0000000-0000-4000-8000-0000000000d1"
	const fields = `"duration_seconds":900,"tags":["corrected"]`
	const revision = "f453a38ce4d7da8b30d762e9250d54456ff3c017c9cc6df79458a99e7f351d01"
	req := httptest.NewRequest(http.MethodPut, path, strings.NewReader("{"+fields+`,"revision":"`+revision+`"}`))
	req.Header.Set("Content-Type", "application/json")
	requireBody(t, s.serve(t, primaryRole, admin, req), http.StatusNoContent, "")
}
