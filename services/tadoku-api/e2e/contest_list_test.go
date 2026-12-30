package e2e_test

import (
	"context"
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"os"
	"path/filepath"
	"testing"

	"github.com/jackc/pgx/v5"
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

func TestModerationContestList(t *testing.T) {
	t.Parallel()
	const dir = "testdata/ModerationContestList"
	access, err := os.ReadFile(filepath.Join(dir, "contest-moderation-access.json"))
	if err != nil {
		t.Fatal(err)
	}
	var accounts []string
	if err := json.Unmarshal(access, &accounts); err != nil {
		t.Fatal(err)
	}

	primary, other := newFixtureScenario(t), newFixtureScenario(t)
	seed := tenantSeed{relationships: []string{filepath.Join(dir, "relationships.json")}}
	other.seed(t, primaryRole, seed)
	seed.finalize = []string{filepath.Join(dir, "finalize.sql")}
	primary.seed(t, primaryRole, seed)
	key := primary.tenant(t, primaryRole)
	impl := implementation{name: "tadoku-api", handler: api.handler}
	denied := func(s *fixtureScenario, want int) {
		t.Helper()
		req := httptest.NewRequest(http.MethodGet, "/immersion/admin/contests?page=bad", nil)
		got := s.serve(t, primaryRole, admin, req)
		if got.Code != want || got.Body.Len() != 0 {
			t.Fatalf("got %d %s, want %d before parsing the page", got.Code, got.Body, want)
		}
	}

	denied(primary, http.StatusNotFound)
	if err := flipt.Grant(key.Key(), featureflags.ContestModeration, accounts...); err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name   string
		status int
	}{
		{"401_guest", http.StatusUnauthorized},
		{"403_non_admin", http.StatusForbidden},
		{"400_negative_page", http.StatusBadRequest},
		{"200_private", http.StatusOK},
		{"200_next_page", http.StatusOK},
	} {
		t.Run(test.name, func(t *testing.T) {
			primary.checkCase(t, filepath.Join(dir, test.name), test.status, impl)
		})
	}
	primary.checkCase(t, "testdata/ImmersionFeatureFlagDecisions/200_user_safe_default", http.StatusOK, impl)

	denied(other, http.StatusNotFound)
	otherKey := other.tenant(t, primaryRole)
	if err := flipt.Grant(otherKey.Key(), featureflags.ContestModeration, accounts...); err != nil {
		t.Fatal(err)
	}
	other.checkCase(t, filepath.Join(dir, "200_empty_tenant"), http.StatusOK, impl)

	err = api.db.SeedTenant(t.Context(), key, func(ctx context.Context, tx pgx.Tx) error {
		_, err := tx.Exec(ctx, "delete from permission_relationships where relation = 'admins'")
		return err
	})
	if err != nil {
		t.Fatal(err)
	}
	denied(primary, http.StatusForbidden)
}
