package e2e_test

import (
	"net/http"
	"testing"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/app/permissionmodel"
	featureauthz "github.com/tadoku/tadoku/services/tadoku-api/features/authz"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

func TestContestCreationPermissions(t *testing.T) {
	t.Parallel()

	const createdID = "52fdfc07-2182-454f-963f-5f0f9a621d72"
	userID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	adminID := uuid.MustParse("22222222-2222-4222-8222-222222222222")
	user2ID := uuid.MustParse("44444444-4444-4444-8444-444444444444")

	model, err := permissionmodel.New()
	if err != nil {
		t.Fatal(err)
	}
	tuples := featureauthz.NewRepository(api.db.AppPool)
	checker := permissions.NewChecker(tuples, model)
	relationships := permissions.NewRelationships(tuples, model)
	moderateCheck := contests.Permissions.MustPermit("moderate").On(createdID)
	objectFilter := permissions.OnObject(contests.Permissions.Object(createdID))
	impl := implementation{name: "tadoku-api", handler: api.handler}

	cases := []struct {
		name      string
		directory string
		wantOwner *uuid.UUID
		checks    []struct {
			name  string
			actor uuid.UUID
			other bool
			want  bool
		}
	}{
		{
			name:      "community contest",
			directory: "testdata/CreateContest/200_member_creates_same_day_contest",
			wantOwner: &userID,
			checks: []struct {
				name  string
				actor uuid.UUID
				other bool
				want  bool
			}{
				{name: "owner", actor: userID, want: true},
				{name: "admin", actor: adminID, want: true},
				{name: "other user", actor: user2ID, want: false},
				{name: "owner in other tenant", actor: userID, other: true, want: false},
			},
		},
		{
			name:      "official contest",
			directory: "testdata/CreateContest/200_admin_creates_official_past_contest",
			checks: []struct {
				name  string
				actor uuid.UUID
				other bool
				want  bool
			}{
				{name: "admin", actor: adminID, want: true},
				{name: "non-admin", actor: userID, want: false},
				{name: "admin in other tenant", actor: adminID, other: true, want: false},
			},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			t.Parallel()

			s := newFixtureScenario(t, alphaAsOther)
			s.seed(t, alphaAsOther.role, tenantSeed{})
			s.runCase(t, tc.directory, http.StatusOK, fixtureInstant, impl)

			primaryCtx := tenant.WithKey(t.Context(), s.tenant(t, primaryRole).Key())
			otherCtx := tenant.WithKey(t.Context(), s.tenant(t, alphaAsOther.role).Key())

			rows, err := relationships.Read(primaryCtx, objectFilter)
			if err != nil {
				t.Fatal(err)
			}
			if tc.wantOwner == nil {
				if len(rows) != 0 {
					t.Fatalf("stored relationships = %+v, want none", rows)
				}
			} else {
				created := contests.Contest{ID: uuid.MustParse(createdID), OwnerUserID: *tc.wantOwner}
				want := created.CreationRelationships()
				if len(rows) != 1 || rows[0] != want[0] {
					t.Fatalf("stored relationships = %+v, want %+v", rows, want)
				}
			}

			for _, check := range tc.checks {
				ctx := primaryCtx
				if check.other {
					ctx = otherCtx
				}
				allowed, err := checker.AllowedFor(ctx, moderateCheck, check.actor)
				if err != nil {
					t.Fatalf("%s: %v", check.name, err)
				}
				if allowed != check.want {
					t.Errorf("%s: allowed = %t, want %t", check.name, allowed, check.want)
				}
			}
		})
	}
}
