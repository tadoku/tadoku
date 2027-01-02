package e2e_test

import (
	"encoding/json"
	"net/http"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
)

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
