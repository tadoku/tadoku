package leaderboard

import (
	"strconv"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func TestYearlyRequestValidateRejectsOutOfRangeYears(t *testing.T) {
	t.Parallel()
	const want = "year must be between 1 and 9999"

	for _, year := range []int{0, 10000, 1<<32 + 2026} {
		t.Run(strconv.Itoa(year), func(t *testing.T) {
			err := YearlyRequest{Year: year}.Validate()
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != want {
				t.Errorf("Validate() error = %v, want invalid input %q", err, want)
			}
		})
	}

	t.Run("2026", func(t *testing.T) {
		if err := (YearlyRequest{Year: 2026}).Validate(); err != nil {
			t.Errorf("Validate() error = %v, want nil", err)
		}
	})
}

func TestNormalizeClearsEmptyLanguageCode(t *testing.T) {
	t.Parallel()

	t.Run("empty", func(t *testing.T) {
		t.Parallel()
		empty := ""
		got := normalize(Request{LanguageCode: &empty, PageSize: 10})
		if got.LanguageCode != nil {
			t.Errorf("LanguageCode = %v, want nil", got.LanguageCode)
		}
		if filtered(got) {
			t.Error("filtered() = true, want false")
		}
	})

	t.Run("jpn", func(t *testing.T) {
		t.Parallel()
		code := "jpn"
		got := normalize(Request{LanguageCode: &code, PageSize: 10})
		if got.LanguageCode == nil || *got.LanguageCode != "jpn" {
			t.Errorf("LanguageCode = %v, want jpn", got.LanguageCode)
		}
		if !filtered(got) {
			t.Error("filtered() = false, want true")
		}
	})

	t.Run("absent", func(t *testing.T) {
		t.Parallel()
		got := normalize(Request{PageSize: 10})
		if got.LanguageCode != nil {
			t.Errorf("LanguageCode = %v, want nil", got.LanguageCode)
		}
		if filtered(got) {
			t.Error("filtered() = true, want false")
		}
	})
}
