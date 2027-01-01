package e2e_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"strings"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
)

func TestListContests(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"guest", "defaults", "hide", "private", "from", "total"}, want: http.StatusOK},
		{description: []string{"guest", "owner", "filter", "hides", "private", "unofficial"}, want: http.StatusOK},
		{description: []string{"user", "owner", "filter", "hides", "other", "users", "private"}, want: http.StatusOK},
		{description: []string{"owner", "filter", "shows", "own", "private"}, want: http.StatusOK},
		{description: []string{"owner", "without", "filter", "shows", "own", "private"}, want: http.StatusOK},
		{description: []string{"guest", "include", "deleted", "is", "ignored"}, want: http.StatusOK},
		{description: []string{"user", "include", "deleted", "is", "ignored"}, want: http.StatusOK},
		{description: []string{"admin", "includes", "private", "and", "deleted"}, want: http.StatusOK},
		{description: []string{"admin", "owner", "filter", "shows", "other", "users", "private"}, want: http.StatusOK},
		{description: []string{"first", "page", "token", "excludes", "hidden", "private"}, want: http.StatusOK},
		{
			description: []string{"invalid", "user", "id"},
			want:        http.StatusBadRequest,
		},
		{description: []string{"malformed", "official"}, want: http.StatusBadRequest},
		{description: []string{"malformed", "page"}, want: http.StatusBadRequest},
		{description: []string{"malformed", "page", "omits", "reflected", "input"}, want: http.StatusBadRequest},
		{description: []string{"empty", "owner", "filter"}, want: http.StatusOK},
		{description: []string{"page", "beyond", "visible", "rows"}, want: http.StatusOK},
		{description: []string{"negative", "page"}, want: http.StatusBadRequest},
		{description: []string{"negative", "page", "size"}, want: http.StatusBadRequest},
		{description: []string{"offset", "overflow"}, want: http.StatusOK},
		{description: []string{"maximum", "page"}, want: http.StatusOK},
		{description: []string{"explicit", "zero", "page", "size"}, want: http.StatusOK},
		{description: []string{"upcoming", "soonest", "first"}, want: http.StatusOK},
		{description: []string{"upcoming", "second", "page"}, want: http.StatusOK},
		{description: []string{"upcoming", "none"}, want: http.StatusOK},
		{description: []string{"upcoming", "false", "keeps", "created", "order"}, want: http.StatusOK},
		{description: []string{"malformed", "upcoming"}, want: http.StatusBadRequest},
		{description: []string{"missing", "owner", "excluded", "from", "total"}, want: http.StatusOK},
	}

	for _, test := range tests {
		name := APITestName("ListContests", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want,
				implementation{name: "tadoku-api", handler: api.handler},
			)
		})
	}
}

func moderationAccounts(t *testing.T, dir string) []string {
	t.Helper()
	access, err := os.ReadFile(filepath.Join(dir, "contest-moderation-access.json"))
	if err != nil {
		t.Fatal(err)
	}
	var accounts []string
	if err := json.Unmarshal(access, &accounts); err != nil {
		t.Fatal(err)
	}
	return accounts
}

func TestModerationRegistrationUpdateAccess(t *testing.T) {
	t.Parallel()
	const dir = "testdata/ModerationRegistrationUpdate"
	impl := implementation{name: "tadoku-api", handler: api.handler}
	s := newFixtureScenario(t)
	key := s.tenant(t, primaryRole)
	if err := flipt.Grant(key.Key(), featureflags.ContestModeration, moderationAccounts(t, dir)...); err != nil {
		t.Fatal(err)
	}
	s.runCase(t, filepath.Join(dir, "401_guest"), http.StatusUnauthorized, fixtureInstant, impl)
}

func TestModerationContestList(t *testing.T) {
	t.Parallel()
	const dir = "testdata/ModerationContestList"
	const participants = "testdata/ModerationParticipantList"
	const logs = "testdata/ModerationParticipantLogs"
	const registration = "testdata/ModerationRegistrationPreview"
	const preview = "testdata/ModerationScorePreview"
	const original = "testdata/ModerationOriginalLog"
	const audit = "testdata/ModerationContestAudit"
	accounts := moderationAccounts(t, dir)

	primary, other := newFixtureScenario(t), newFixtureScenario(t)
	seed := tenantSeed{}
	other.seed(t, primaryRole, seed)
	seed.finalize = []string{
		filepath.Join(dir, "finalize.sql"),
		filepath.Join(participants, "finalize.sql"),
		filepath.Join(audit, "finalize.sql"),
	}
	primary.seed(t, primaryRole, seed)
	key := primary.tenant(t, primaryRole)
	handler, registry := scoringTestRouter(t)
	impl := implementation{name: "tadoku-api", handler: handler}
	denied := func(s *fixtureScenario, want int) {
		t.Helper()
		req := httptest.NewRequest(
			http.MethodPost,
			"/immersion/admin/contests/invalid/moderation/participants/invalid/logs/invalid/score-preview",
			nil,
		)
		if got := s.serve(t, primaryRole, admin, req); got.Code != want || got.Body.Len() != 0 {
			t.Fatalf("score preview got %d %s, want %d before parsing input", got.Code, got.Body, want)
		}
		for _, path := range []string{
			"/immersion/admin/contests?page=bad",
			"/immersion/admin/contests/invalid/moderation/participants",
			"/immersion/admin/contests/invalid/moderation/audit",
			"/immersion/admin/contests/invalid/moderation/participants/invalid/logs",
			"/immersion/admin/contests/invalid/moderation/participants/invalid/registration-preview",
			"/immersion/admin/contests/invalid/moderation/participants/invalid/logs/invalid/original",
		} {
			req := httptest.NewRequest(http.MethodGet, path, nil)
			got := s.serve(t, primaryRole, admin, req)
			if got.Code != want || got.Body.Len() != 0 {
				t.Fatalf("%s got %d %s, want %d before parsing parameters", path, got.Code, got.Body, want)
			}
		}
	}

	denied(primary, http.StatusNotFound)
	if err := flipt.Grant(key.Key(), featureflags.ContestModeration, accounts...); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		directory string
		name      string
		status    int
	}{
		{dir, "401_guest", http.StatusUnauthorized},
		{dir, "400_negative_page", http.StatusBadRequest},
		{dir, "200_private", http.StatusOK},
		{dir, "200_next_page", http.StatusOK},
		{participants, "401_guest", http.StatusUnauthorized},
		{participants, "400_query_too_long", http.StatusBadRequest},
		{participants, "200_tied", http.StatusOK},
		{participants, "200_zero_logs", http.StatusOK},
		{participants, "200_search", http.StatusOK},
		{participants, "200_empty", http.StatusOK},
		{participants, "404_deleted", http.StatusNotFound},
		{participants, "404_missing_owner", http.StatusNotFound},
		{registration, "401_guest", http.StatusUnauthorized},
		{registration, "200_drop_english", http.StatusOK},
		{registration, "200_add_japanese", http.StatusOK},
		{registration, "404_removed", http.StatusNotFound},
		{preview, "401_guest", http.StatusUnauthorized},
		{preview, "200_contest", http.StatusOK},
		{preview, "200_duration", http.StatusOK},
		{logs, "401_guest", http.StatusUnauthorized},
		{logs, "400_negative_page", http.StatusBadRequest},
		{logs, "200_first_page", http.StatusOK},
		{logs, "200_next_page", http.StatusOK},
		{logs, "200_no_logs", http.StatusOK},
		{logs, "404_removed", http.StatusNotFound},
		{logs, "404_deleted_contest", http.StatusNotFound},
		{original, "401_guest", http.StatusUnauthorized},
		{original, "200_profile", http.StatusOK},
		{original, "404_wrong_participant", http.StatusNotFound},
		{original, "404_detached", http.StatusNotFound},
		{audit, "401_guest", http.StatusUnauthorized},
		{audit, "200_first_page", http.StatusOK},
		{audit, "200_with_registrations", http.StatusOK},
		{audit, "200_registration_history", http.StatusOK},
		{audit, "200_next_page", http.StatusOK},
		{audit, "200_former_participant", http.StatusOK},
		{audit, "404_deleted_contest", http.StatusNotFound},
	} {
		t.Run(filepath.Base(test.directory)+"/"+test.name, func(t *testing.T) {
			primary.checkCase(t, filepath.Join(test.directory, test.name), test.status, impl)
		})
	}
	for _, name := range []string{"200_edited_entry", "200_replaced_entry", "200_already_registered"} {
		t.Run(filepath.Join("ModerationRegistrationPreview", name), func(t *testing.T) {
			directory := filepath.Join(registration, name)
			scenario := newFixtureScenario(t)
			fixture := seed
			fixture.finalize = append(seed.finalize, filepath.Join(directory, "finalize.sql"))
			scenario.seed(t, primaryRole, fixture)
			tenant := scenario.tenant(t, primaryRole)
			if err := flipt.Grant(tenant.Key(), featureflags.ContestModeration, accounts...); err != nil {
				t.Fatal(err)
			}
			scenario.checkCase(t, directory, http.StatusOK, impl)
		})
	}
	checkScoringOutcomes(t, registry, "")
	primary.checkCase(t, "testdata/ImmersionFeatureFlagDecisions/200_user_safe_default", http.StatusOK, impl)

	denied(other, http.StatusNotFound)
	otherKey := other.tenant(t, primaryRole)
	if err := flipt.Grant(otherKey.Key(), featureflags.ContestModeration, accounts...); err != nil {
		t.Fatal(err)
	}
	other.checkCase(t, filepath.Join(dir, "200_empty_tenant"), http.StatusOK, impl)
	other.checkCase(t, filepath.Join(participants, "404_other_tenant"), http.StatusNotFound, impl)
	other.checkCase(t, filepath.Join(logs, "404_other_tenant"), http.StatusNotFound, impl)
	other.checkCase(t, filepath.Join(original, "404_other_tenant"), http.StatusNotFound, impl)
	other.checkCase(t, filepath.Join(audit, "404_other_tenant"), http.StatusNotFound, impl)

	impact := readHTTPRequest(t, filepath.Join(registration, "200_drop_english"))
	defer impact.Body.Close()
	if got := other.serveFixture(t, impl.handler, impact, ""); got.Code != http.StatusNotFound {
		t.Fatalf("cross-tenant registration preview got %d, want 404", got.Code)
	}
	for _, query := range []string{"", "language=fra", "language=eng&language=eng"} {
		invalid := httptest.NewRequest(http.MethodGet, impact.URL.Path+"?"+query, nil)
		if got := primary.serve(t, primaryRole, admin, invalid); got.Code != http.StatusBadRequest {
			t.Errorf("registration preview with %q got %d, want 400", query, got.Code)
		}
	}

	req := readHTTPRequest(t, filepath.Join(preview, "200_contest"))
	defer req.Body.Close()
	if got := other.serveFixture(t, impl.handler, req, ""); got.Code != http.StatusNotFound || got.Body.Len() != 0 {
		t.Fatalf("cross-tenant score preview got %d %s, want 404", got.Code, got.Body)
	}

	for _, body := range []string{
		`{"duration_seconds":150}`,
		`{"duration_seconds":150,"tags":null}`,
		`{"duration_seconds":150,"tags":["x",null]}`,
		`{"duration_seconds":150,"tags":["x","x","x","x","x","x","x","x","x","x","x"]}`,
		`{"duration_seconds":150,"tags":[" ` + strings.Repeat("x", 50) + `"]}`,
	} {
		invalid := httptest.NewRequest(http.MethodPost, req.URL.Path, strings.NewReader(body))
		invalid.Header.Set("Content-Type", "application/json")
		got := primary.serve(t, primaryRole, admin, invalid)
		if got.Code != http.StatusBadRequest {
			t.Errorf("preview with %s got %d, want 400", body, got.Code)
		}
	}

	end := time.Date(2026, 10, 1, 0, 0, 0, 0, time.UTC)
	primary.clock.Set(end.Add(-time.Second))
	primary.checkCase(t, filepath.Join(participants, "200_tied"), http.StatusOK, impl)
	primary.clock.Set(end)
	primary.checkCase(t, filepath.Join(participants, "200_finished"), http.StatusOK, impl)

	primary.clock.Set(fixtureInstant.AddDate(0, 1, 0))
	primary.checkCase(t, filepath.Join(preview, "200_contest"), http.StatusOK, impl)
}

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

	send := func(as member, method, path, body string, want int) string {
		t.Helper()
		req := httptest.NewRequest(method, path, strings.NewReader(body))
		req.Header.Set("Content-Type", "application/json")
		got := s.serve(t, primaryRole, as, req)
		if got.Code != want {
			t.Fatalf("%s %s as %s got %d %s, want %d", method, path, as, got.Code, got.Body, want)
		}
		return got.Body.String()
	}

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
	send(user2, http.MethodPut, entry, body, http.StatusForbidden)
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
