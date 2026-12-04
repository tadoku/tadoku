package contests

import (
	"context"
	"errors"
	"fmt"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

func TestCreateContestParametersRejectsMissingSignedOwnerFields(t *testing.T) {
	now := time.Date(2026, time.September, 12, 12, 0, 0, 0, time.UTC)
	valid := CreateContestParameters{
		ContestStart:            now,
		ContestEnd:              now,
		RegistrationEnd:         now,
		Title:                   "Valid title",
		ActivityTypeIDAllowList: []int32{1},
	}
	validOwnerID := uuid.MustParse("11111111-1111-4111-8111-111111111111")

	tests := []struct {
		name             string
		ownerID          uuid.UUID
		ownerDisplayName string
		message          string
	}{
		{name: "nil owner ID", ownerID: uuid.Nil, ownerDisplayName: "Reader One", message: "invalid contest OwnerUserID: must not be nil"},
		{name: "empty owner display name", ownerID: validOwnerID, message: "invalid contest OwnerUserDisplayName: must not be empty"},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := valid.validate(test.ownerID, test.ownerDisplayName, false, now)
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.message {
				t.Errorf("validate error=%v, want invalid input %q", err, test.message)
			}
		})
	}
}

func TestCreateContestParametersNormalizeTitle(t *testing.T) {
	parameters := CreateContestParameters{Title: "  Valid title  "}
	got := parameters.normalize()
	if got.Title != "Valid title" {
		t.Errorf("normalize Title=%q, want %q", got.Title, "Valid title")
	}
	if parameters.Title != "  Valid title  " {
		t.Errorf("original Title=%q, want unchanged padded value", parameters.Title)
	}
}

func TestCreateContestParametersRejectsWhitespaceOnlyTitle(t *testing.T) {
	now := time.Date(2026, time.September, 12, 12, 0, 0, 0, time.UTC)
	ownerID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	parameters := CreateContestParameters{
		ContestStart:            now,
		ContestEnd:              now,
		RegistrationEnd:         now,
		Title:                   "    ",
		ActivityTypeIDAllowList: []int32{1},
	}
	parameters = parameters.normalize()
	want := "invalid contest Title: must contain more than three characters"
	err := parameters.validate(ownerID, "Reader One", false, now)
	if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
		t.Errorf("validate error=%v, want invalid input %q", err, want)
	}
}

func TestCreateContestParametersTitleMaxLength(t *testing.T) {
	now := time.Date(2026, time.September, 12, 12, 0, 0, 0, time.UTC)
	ownerID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	base := CreateContestParameters{
		ContestStart:            now,
		ContestEnd:              now,
		RegistrationEnd:         now,
		ActivityTypeIDAllowList: []int32{1},
	}
	wantTooLong := "invalid contest Title: must be at most 255 characters"

	for _, test := range []struct {
		name  string
		title string
		want  string
	}{
		{name: "255 ascii runes", title: strings.Repeat("a", 255)},
		{name: "255 multi-byte runes", title: strings.Repeat("猫", 255)},
		{name: "256 ascii runes", title: strings.Repeat("a", 256), want: wantTooLong},
		{name: "256 multi-byte runes", title: strings.Repeat("猫", 256), want: wantTooLong},
	} {
		t.Run(test.name, func(t *testing.T) {
			parameters := base
			parameters.Title = test.title
			err := parameters.validate(ownerID, "Reader One", false, now)
			if test.want == "" {
				if err != nil {
					t.Errorf("validate error=%v, want nil", err)
				}
				return
			}
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.want {
				t.Errorf("validate error=%v, want invalid input %q", err, test.want)
			}
		})
	}
}

func TestCreateContestParametersRejectsNonStorableTitleAndDescription(t *testing.T) {
	now := time.Date(2026, time.September, 12, 12, 0, 0, 0, time.UTC)
	ownerID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	base := CreateContestParameters{
		ContestStart:            now,
		ContestEnd:              now,
		RegistrationEnd:         now,
		Title:                   "Valid title",
		ActivityTypeIDAllowList: []int32{1},
	}
	wantTitle := "invalid contest Title: must be valid UTF-8 without a NUL character"
	wantDescription := "invalid contest Description: must be valid UTF-8 without a NUL character"
	nulDescription := "hi\x00"
	invalidDescription := "hi\xff"
	validDescription := "ok"

	for _, test := range []struct {
		name        string
		title       string
		description *string
		want        string
	}{
		{name: "NUL title", title: "NUL\x00 title", want: wantTitle},
		{name: "invalid UTF-8 title", title: "bad\xff title", want: wantTitle},
		{name: "NUL description", title: "Valid title", description: &nulDescription, want: wantDescription},
		{name: "invalid UTF-8 description", title: "Valid title", description: &invalidDescription, want: wantDescription},
		{name: "nil description", title: "Valid title"},
		{name: "valid description", title: "Valid title", description: &validDescription},
	} {
		t.Run(test.name, func(t *testing.T) {
			parameters := base
			parameters.Title = test.title
			parameters.Description = test.description
			err := parameters.validate(ownerID, "Reader One", false, now)
			if test.want == "" {
				if err != nil {
					t.Errorf("validate error=%v, want nil", err)
				}
				return
			}
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.want {
				t.Errorf("validate error=%v, want invalid input %q", err, test.want)
			}
		})
	}
}

func TestCheckContestCreationYearlyLimit(t *testing.T) {
	tests := []struct {
		name            string
		createdThisYear int64
		want            error
	}{
		{name: "below limit", createdThisYear: contestCreationYearlyLimit - 1, want: nil},
		{name: "at limit", createdThisYear: contestCreationYearlyLimit, want: ErrContestCreationForbidden},
		{name: "above limit", createdThisYear: contestCreationYearlyLimit + 1, want: ErrContestCreationForbidden},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := checkContestCreationYearlyLimit(test.createdThisYear)
			if !errors.Is(err, test.want) {
				t.Errorf("checkContestCreationYearlyLimit(%d) error=%v, want %v", test.createdThisYear, err, test.want)
			}
		})
	}
}

func yearlyLimitContest(year int, title string) CreateContestParameters {
	return CreateContestParameters{
		ContestStart:            time.Date(year, time.October, 1, 0, 0, 0, 0, time.UTC),
		ContestEnd:              time.Date(year, time.October, 31, 0, 0, 0, 0, time.UTC),
		RegistrationEnd:         time.Date(year, time.September, 30, 0, 0, 0, 0, time.UTC),
		Title:                   title,
		ActivityTypeIDAllowList: []int32{1},
	}
}

func TestCreateContestYearlyLimitUnderUserLock(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	year := time.Now().UTC().Year()
	ownerID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	now := time.Date(year, time.September, 12, 12, 0, 0, 0, time.UTC)
	seedContestsCreatedThisYear(t, tenantCtx, db, ownerID, year, contestCreationYearlyLimit-1)

	service := NewService(NewContestsRepository(db.Pool))
	member := MemberCreator{ID: ownerID, DisplayName: "Owner"}
	accountCreatedAt := time.Date(year-1, time.January, 1, 0, 0, 0, 0, time.UTC)
	const workers = 4
	start := make(chan struct{})
	errs := make(chan error, workers)
	var wg sync.WaitGroup
	for i := 0; i < workers; i++ {
		wg.Add(1)
		go func(i int) {
			defer wg.Done()
			<-start
			pending, err := service.PrepareMemberContest(tenantCtx, yearlyLimitContest(year, fmt.Sprintf("Concurrent %d", i)), member, now)
			if err != nil {
				errs <- err
				return
			}
			contest, err := pending.CheckAccountAge(accountCreatedAt)
			if err != nil {
				errs <- err
				return
			}
			errs <- postgres.RunInTransaction(tenantCtx, db.Pool, func(ctx context.Context) error {
				executor, err := postgres.Executor(ctx, db.Pool)
				if err != nil {
					return err
				}
				var locked uuid.UUID
				if err := executor.QueryRow(ctx, `select id from users where id = $1 for update`, ownerID).Scan(&locked); err != nil {
					return err
				}
				_, err = service.CreateContest(ctx, contest)
				return err
			})
		}(i)
	}
	close(start)
	wg.Wait()
	close(errs)

	var succeeded, forbidden int
	for err := range errs {
		switch {
		case err == nil:
			succeeded++
		case errors.Is(err, ErrContestCreationForbidden):
			forbidden++
		default:
			t.Errorf("unexpected error=%v", err)
		}
	}
	if succeeded != 1 || forbidden != workers-1 {
		t.Fatalf("outcomes succeeded=%d forbidden=%d, want 1 and %d", succeeded, forbidden, workers-1)
	}

	count, err := service.contests.CountContestsCreatedByUserForYear(tenantCtx, ownerID, int32(year))
	if err != nil {
		t.Fatal(err)
	}
	if count != contestCreationYearlyLimit {
		t.Errorf("final count=%d, want %d", count, contestCreationYearlyLimit)
	}
}

func seedContestsCreatedThisYear(
	t *testing.T,
	ctx context.Context,
	db *testpostgres.Database,
	ownerID uuid.UUID,
	year int,
	count int,
) {
	t.Helper()
	if _, err := db.Pool.Exec(ctx, `
		insert into users (tenant, id, display_name, created_at, updated_at)
		values ('tadoku/prod', $1, 'Owner', '2025-01-01', '2025-01-01')
		on conflict (tenant, id) do nothing`, ownerID); err != nil {
		t.Fatal(err)
	}
	if _, err := db.Pool.Exec(ctx, `
		insert into contests (
			tenant, id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end,
			registration_end, title, activity_type_id_allow_list, official, created_at, updated_at
		)
		select
			'tadoku/prod', gen_random_uuid(), $1, 'Owner', false,
			'2026-01-01', '2026-01-31', '2026-01-01', 'Seed', '{}', false,
			make_date($2::int, 1, 1) + (n || ' days')::interval, make_date($2::int, 1, 1)
		from generate_series(1, $3::int) as n`,
		ownerID, year, count); err != nil {
		t.Fatal(err)
	}
}

func TestCheckContestCreatorAccountAge(t *testing.T) {
	now := time.Date(2026, 3, 31, 12, 0, 0, 0, time.UTC)
	oneMonthAgo := now.AddDate(0, -1, 0)

	tests := []struct {
		name             string
		accountCreatedAt time.Time
		want             error
	}{
		{name: "older than one month", accountCreatedAt: oneMonthAgo.Add(-time.Second), want: nil},
		{name: "exactly one month", accountCreatedAt: oneMonthAgo, want: nil},
		{name: "younger than one month", accountCreatedAt: oneMonthAgo.Add(time.Second), want: ErrContestCreatorTooYoung},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := checkContestCreatorAccountAge(test.accountCreatedAt, now)
			if !errors.Is(err, test.want) {
				t.Errorf("checkContestCreatorAccountAge(%v, %v) error=%v, want %v", test.accountCreatedAt, now, err, test.want)
			}
		})
	}
}
