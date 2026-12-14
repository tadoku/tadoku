package leaderboard

import (
	"reflect"
	"slices"
	"strconv"
	"strings"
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

func TestFiltersParseRejectsInvalidValues(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name    string
		filters Filters
		want    string
	}{
		{
			name:    "eleven languages",
			filters: Filters{LanguageCodes: slices.Repeat([]string{"jpn"}, 11)},
			want:    "language must have at most 10 values",
		},
		{
			name:    "empty language",
			filters: Filters{LanguageCodes: []string{""}},
			want:    "language must be 1 to 10 characters",
		},
		{
			name:    "long language",
			filters: Filters{LanguageCodes: []string{"abcdefghijk"}},
			want:    "language must be 1 to 10 characters",
		},
		{
			name:    "NUL language",
			filters: Filters{LanguageCodes: []string{"jp\x00n"}},
			want:    "language must be valid UTF-8 without a NUL character",
		},
		{
			name:    "invalid UTF-8 language",
			filters: Filters{LanguageCodes: []string{"\xff"}},
			want:    "language must be valid UTF-8 without a NUL character",
		},
		{
			name:    "eleven activities",
			filters: Filters{ActivityIDs: []int{1, 2, 1, 2, 1, 2, 1, 2, 1, 2, 1}},
			want:    "activity must have at most 10 values",
		},
		{
			name:    "unknown activity",
			filters: Filters{ActivityIDs: []int{99}},
			want:    "activity must be a known activity id",
		},
		{name: "zero activity", filters: Filters{ActivityIDs: []int{0}}, want: "activity must be a known activity id"},
		{
			name:    "activity past int32",
			filters: Filters{ActivityIDs: []int{1<<32 + 1}},
			want:    "activity must be a known activity id",
		},
		{
			name:    "21 tags",
			filters: Filters{Tags: slices.Repeat([]string{"book"}, 21)},
			want:    "tag must have at most 20 values",
		},
		{name: "blank tag", filters: Filters{Tags: []string{"  "}}, want: "tag must be 1 to 50 characters"},
		{
			name:    "long tag",
			filters: Filters{Tags: []string{" " + strings.Repeat("あ", 51) + " "}},
			want:    "tag must be 1 to 50 characters",
		},
		{
			name:    "NUL tag",
			filters: Filters{Tags: []string{"bo\x00ok"}},
			want:    "tag must be valid UTF-8 without a NUL character",
		},
		{
			name:    "invalid UTF-8 tag",
			filters: Filters{Tags: []string{"\xff"}},
			want:    "tag must be valid UTF-8 without a NUL character",
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			_, err := test.filters.parse()

			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.want {
				t.Errorf("parse() error = %v, want invalid input %q", err, test.want)
			}
		})
	}
}

func TestFiltersParseNormalizesTagsLikeLogWrites(t *testing.T) {
	t.Parallel()

	got, err := Filters{
		LanguageCodes: []string{"jpn", "jpn"},
		ActivityIDs:   []int{2, 2},
		Tags:          []string{" Podcast ", "podcast", "BOOK", strings.Repeat("A", 50)},
	}.parse()

	if err != nil {
		t.Fatal(err)
	}
	want := filter{
		languageCodes: []string{"jpn"},
		activityIDs:   []int16{2},
		tags:          []string{"podcast", "book", strings.Repeat("a", 50)},
	}
	if !reflect.DeepEqual(got, want) {
		t.Errorf("parse() = %+v, want %+v", got, want)
	}
}

func TestFiltersParseTreatsNoValuesAsUnfiltered(t *testing.T) {
	t.Parallel()

	for _, filters := range []Filters{{}, {LanguageCodes: []string{}, ActivityIDs: []int{}, Tags: []string{}}} {
		got, err := filters.parse()
		if err != nil || !got.empty() {
			t.Errorf("parse(%+v) = %+v, %v, want an empty filter", filters, got, err)
		}
	}
}
