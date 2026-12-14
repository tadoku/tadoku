package leaderboard

import (
	"fmt"
	"math"
	"slices"
	"strconv"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

var ErrEntryNotFound = errx.NewNotFoundError("leaderboard entry not found")

// A board names one unfiltered leaderboard: the same name keys its leaderboard_versions row and its cache keys.
type board string

const globalBoard board = "global"

func yearlyBoard(year int16) board { return board("yearly:" + strconv.Itoa(int(year))) }

func contestBoard(id uuid.UUID) board { return board("contest:" + id.String()) }

// Filters holds a request's filter values as received. Values within one filter match any; different filters must all
// match.
type Filters struct {
	LanguageCodes []string
	ActivityIDs   []int
	Tags          []string
}

const (
	maxLanguageFilterValues = 10
	maxActivityFilterValues = 10
	maxTagFilterValues      = 20
	maxLanguageCodeLength   = 10
	maxTagLength            = 50
)

// A filter is a parsed Filters: valid, deduplicated, with tags trimmed and lower-cased as log writes store them. Its
// zero value filters nothing.
type filter struct {
	languageCodes []string
	activityIDs   []int16
	tags          []string
}

func (f Filters) parse() (filter, error) {
	var parsed filter

	if len(f.LanguageCodes) > maxLanguageFilterValues {
		return filter{}, errx.NewInvalidInputError("language must have at most 10 values")
	}
	for _, code := range f.LanguageCodes {
		if !validText(code) {
			return filter{}, errx.NewInvalidInputError("language must be valid UTF-8 without a NUL character")
		}
		if length := utf8.RuneCountInString(code); length < 1 || length > maxLanguageCodeLength {
			return filter{}, errx.NewInvalidInputError("language must be 1 to 10 characters")
		}
		parsed.languageCodes = appendNew(parsed.languageCodes, code)
	}

	if len(f.ActivityIDs) > maxActivityFilterValues {
		return filter{}, errx.NewInvalidInputError("activity must have at most 10 values")
	}
	for _, id := range f.ActivityIDs {
		if id < 1 || id > math.MaxInt16 {
			return filter{}, errx.NewInvalidInputError(fmt.Sprintf("activity %d is not valid", id))
		}
		if _, ok := activities.Find(int32(id)); !ok {
			return filter{}, errx.NewInvalidInputError(fmt.Sprintf("activity %d is not valid", id))
		}
		parsed.activityIDs = appendNew(parsed.activityIDs, int16(id))
	}

	if len(f.Tags) > maxTagFilterValues {
		return filter{}, errx.NewInvalidInputError("tag must have at most 20 values")
	}
	for _, tag := range f.Tags {
		if !validText(tag) {
			return filter{}, errx.NewInvalidInputError("tag must be valid UTF-8 without a NUL character")
		}
		tag = strings.ToLower(strings.TrimSpace(tag))
		if length := utf8.RuneCountInString(tag); length < 1 || length > maxTagLength {
			return filter{}, errx.NewInvalidInputError("tag must be 1 to 50 characters")
		}
		parsed.tags = appendNew(parsed.tags, tag)
	}
	return parsed, nil
}

func (f filter) empty() bool {
	return len(f.languageCodes) == 0 && len(f.activityIDs) == 0 && len(f.tags) == 0
}

func appendNew[T comparable](values []T, value T) []T {
	if slices.Contains(values, value) {
		return values
	}
	return append(values, value)
}

func validText(value string) bool {
	return utf8.ValidString(value) && !strings.ContainsRune(value, 0)
}

type Request struct {
	Filters
	Page paging.Page
}

type ContestRequest struct {
	Request
	ContestID uuid.UUID
}

type ContestEntryRequest struct {
	ContestID uuid.UUID
	UserID    uuid.UUID
}

type YearlyRequest struct {
	Request
	Year int
}

func (r YearlyRequest) Validate() error { return validateYear(r.Year) }

type ContestFacetsRequest struct {
	Filters
	ContestID uuid.UUID
}

type YearlyFacetsRequest struct {
	Filters
	Year int
}

func validateYear(year int) error {
	if year < 1 || year > 9999 {
		return errx.NewInvalidInputError("year must be between 1 and 9999")
	}
	return nil
}

// Facets count the participants behind each filter value, each list under the other filters.
type Facets struct {
	Languages  []LanguageFacet
	Activities []ActivityFacet
	Tags       []TagFacet
}

type LanguageFacet struct {
	Code         string
	Participants int
}

type ActivityFacet struct {
	ID           int32
	Participants int
}

type TagFacet struct {
	Tag          string
	Participants int
}

type Leaderboard struct {
	Entries       []Entry
	TotalSize     int
	NextPageToken string
}

type Entry struct {
	Rank            int
	UserID          uuid.UUID
	UserDisplayName string
	Score           float32
	IsTie           bool
}

type score struct {
	userID uuid.UUID
	value  float64
}

// A page holds scores ordered by score descending, then user ID descending, starting at offset.
// aboveFirst counts board entries scoring above the first score, and throughLast counts entries
// scoring at least the last score; both are zero for an empty page.
type page struct {
	scores      []score
	offset      int
	totalCount  int
	aboveFirst  int
	throughLast int
}

func result(board *page, request paging.Page) *Leaderboard {
	return &Leaderboard{
		Entries:       buildEntries(board),
		TotalSize:     board.totalCount,
		NextPageToken: request.NextToken(board.totalCount),
	}
}
