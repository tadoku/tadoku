package logs

import (
	"reflect"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func TestValidateDescription(t *testing.T) {
	t.Parallel()

	valid := "  chapter 3  "
	if err := validateDescription(nil); err != nil {
		t.Errorf("nil: error = %v, want nil", err)
	}
	if err := validateDescription(&valid); err != nil {
		t.Errorf("valid: error = %v, want nil", err)
	}
	if valid != "  chapter 3  " {
		t.Errorf("valid description changed to %q", valid)
	}

	tooLong := strings.Repeat("あ", descriptionMaxLength+1)
	const want = "description must be at most 255 characters"
	err := validateDescription(&tooLong)
	if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
		t.Errorf("too long: error = %v, want invalid input %q", err, want)
	}
}

func TestFiltersValidateRejectsBlankTagAfterTrim(t *testing.T) {
	t.Parallel()

	err := Filters{Tags: []string{"  "}}.Validate()
	const want = "tag must be 1 to 50 characters"
	if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
		t.Errorf("Validate() error = %v, want invalid input %q", err, want)
	}
}

func TestFiltersQueryNormalizesTagsLikeLogWrites(t *testing.T) {
	t.Parallel()

	filters := Filters{
		Tags: []string{" Podcast ", "podcast", "BOOK", strings.Repeat("A", 50)},
	}
	if err := filters.Validate(); err != nil {
		t.Fatal(err)
	}

	got := filters.query()
	want := queryFilters{
		tags: []string{"podcast", "book", strings.Repeat("a", 50)},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("query() = %+v, want %+v", got, want)
	}
}

func TestYearlyStatisticsRejectOutOfRangeYears(t *testing.T) {
	t.Parallel()
	service := NewService(nil, false)
	userID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	const want = "year must be between 1 and 9999"

	for _, year := range []int{0, 10000, 40000} {
		t.Run(strconv.Itoa(year), func(t *testing.T) {
			_, err := service.YearlyActivity(t.Context(), userID, year)
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
				t.Errorf("YearlyActivity: error=%v, want invalid input %q", err, want)
			}

			_, err = service.YearlyScores(t.Context(), userID, year)
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
				t.Errorf("YearlyScores: error=%v, want invalid input %q", err, want)
			}

			_, err = service.YearlyActivitySplit(t.Context(), userID, year)
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
				t.Errorf("YearlyActivitySplit: error=%v, want invalid input %q", err, want)
			}
		})
	}
}

func TestRegistrationsForRescoringIncludesContestEndDay(t *testing.T) {
	t.Parallel()

	registrationID := uuid.MustParse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaaa")
	contestID := uuid.MustParse("bbbbbbbb-bbbb-4bbb-8bbb-bbbbbbbbbbbb")
	officialRegistrationID := uuid.MustParse("cccccccc-cccc-4ccc-8ccc-cccccccccccc")
	officialContestID := uuid.MustParse("dddddddd-dddd-4ddd-8ddd-dddddddddddd")
	contestEnd := time.Date(2026, 9, 12, 0, 0, 0, 0, time.UTC)
	log := &Log{
		Registrations: []RegistrationReference{
			{
				RegistrationID: registrationID,
				ContestID:      contestID,
				ContestEnd:     contestEnd,
			},
			{
				RegistrationID: officialRegistrationID,
				ContestID:      officialContestID,
				ContestEnd:     contestEnd,
				Official:       true,
			},
		},
	}
	want := []logscore.Target{
		{
			RegistrationID: registrationID,
			ContestID:      contestID,
		},
		{
			RegistrationID: officialRegistrationID,
			ContestID:      officialContestID,
			Official:       true,
		},
	}

	duringEndDay := NewService(nil, true).RegistrationsForRescoring(
		log,
		time.Date(2026, 9, 12, 15, 0, 0, 0, time.UTC),
	)
	if len(duringEndDay) != len(want) || duringEndDay[0] != want[0] || duringEndDay[1] != want[1] {
		t.Errorf("during end day: got %#v, want %#v", duringEndDay, want)
	}

	afterEndDay := NewService(nil, true).RegistrationsForRescoring(
		log,
		time.Date(2026, 9, 13, 0, 0, 0, 0, time.UTC),
	)
	if len(afterEndDay) != 0 {
		t.Errorf("after end day: got %#v, want none", afterEndDay)
	}

	disabled := NewService(nil, false).RegistrationsForRescoring(
		log,
		time.Date(2026, 9, 12, 15, 0, 0, 0, time.UTC),
	)
	if disabled != nil {
		t.Errorf("scoring engine disabled: got %#v, want nil", disabled)
	}
}
