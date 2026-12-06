package paging_test

import (
	"math"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func TestParseRejectsNegativeValues(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		name         string
		size, number *int
		want         string
	}{
		{name: "negative size", size: new(-1), want: "page_size must not be negative"},
		{name: "negative number", number: new(-1), want: "page must not be negative"},
		{name: "both negative", size: new(-1), number: new(-1), want: "page_size must not be negative"},
	} {
		t.Run(test.name, func(t *testing.T) {
			_, err := paging.Parse(test.size, test.number, 10, 100)

			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.want {
				t.Fatalf("err = %v, want invalid input %q", err, test.want)
			}
		})
	}
}

func TestParseSize(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		name string
		size *int
		want int
	}{
		{name: "omitted", want: 25},
		{name: "zero", size: new(0), want: 25},
		{name: "within maximum", size: new(7), want: 7},
		{name: "at maximum", size: new(50), want: 50},
		{name: "above maximum", size: new(51), want: 50},
	} {
		t.Run(test.name, func(t *testing.T) {
			page, err := paging.Parse(test.size, nil, 25, 50)

			if err != nil || page.Size() != test.want {
				t.Fatalf("Size() = %d, %v; want %d", page.Size(), err, test.want)
			}
		})
	}
}

func TestOffsetAndNextToken(t *testing.T) {
	t.Parallel()

	for _, test := range []struct {
		name     string
		number   int
		total    int
		offset   int64
		offset32 int32
		next     string
	}{
		{name: "first page with more", number: 0, total: 11, offset: 0, offset32: 0, next: "1"},
		{name: "page ending at total", number: 1, total: 20, offset: 10, offset32: 10, next: ""},
		{name: "page past total", number: 5, total: 20, offset: 50, offset32: 50, next: ""},
		{name: "beyond int32", number: math.MaxInt32, total: 20, offset: 10 * math.MaxInt32, offset32: math.MaxInt32},
		{name: "beyond int64", number: math.MaxInt, total: 20, offset: math.MaxInt64, offset32: math.MaxInt32},
		{
			name:     "int32 offset saturated below total",
			number:   214748365,
			total:    2147483658,
			offset:   2147483650,
			offset32: math.MaxInt32,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			page, err := paging.Parse(new(10), new(test.number), 10, 100)
			if err != nil {
				t.Fatal(err)
			}

			if page.Offset() != test.offset || page.Offset32() != test.offset32 {
				t.Errorf("offsets = %d, %d; want %d, %d", page.Offset(), page.Offset32(), test.offset, test.offset32)
			}
			if got := page.NextToken(test.total); got != test.next {
				t.Errorf("NextToken(%d) = %q, want %q", test.total, got, test.next)
			}
		})
	}
}

func TestZeroPageHasNoNextToken(t *testing.T) {
	t.Parallel()

	if got := (paging.Page{}).NextToken(1); got != "" {
		t.Errorf("NextToken(1) = %q, want \"\"", got)
	}
}
