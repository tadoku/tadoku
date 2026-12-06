package contests

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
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
		{
			name:        "NUL description",
			title:       "Valid title",
			description: &nulDescription,
			want:        wantDescription,
		},
		{
			name:        "invalid UTF-8 description",
			title:       "Valid title",
			description: &invalidDescription,
			want:        wantDescription,
		},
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
