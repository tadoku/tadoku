package paging

import (
	"math"
	"strconv"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

// Page is a validated page request: its size is between 1 and the endpoint's maximum, and its number is not negative.
// Only Parse makes a valid Page; the zero value has size 0 and yields no next token.
type Page struct {
	size   int
	number int
}

// Parse reads the optional page_size and page parameters. An omitted or zero size means defaultSize, and a size above
// maxSize means maxSize. defaultSize must be between 1 and maxSize.
func Parse(size, number *int, defaultSize, maxSize int) (Page, error) {
	page := Page{size: defaultSize}
	if size != nil && *size < 0 {
		return Page{}, errx.NewInvalidInputError("page_size must not be negative")
	}
	if number != nil && *number < 0 {
		return Page{}, errx.NewInvalidInputError("page must not be negative")
	}
	if size != nil && *size > 0 {
		page.size = min(*size, maxSize)
	}
	if number != nil {
		page.number = *number
	}
	return page, nil
}

func (p Page) Size() int { return p.size }

// Offset saturates at math.MaxInt64 instead of overflowing.
func (p Page) Offset() int64 {
	if p.size > 0 && int64(p.number) > math.MaxInt64/int64(p.size) {
		return math.MaxInt64
	}
	return int64(p.number) * int64(p.size)
}

// Offset32 saturates at math.MaxInt32, for queries that take an int4 offset.
func (p Page) Offset32() int32 { return int32(min(p.Offset(), math.MaxInt32)) }

// NextToken returns the next page number, or "" when this page reaches total.
func (p Page) NextToken(total int) string {
	if p.size > 0 && int64(p.size) < int64(total)-p.Offset() {
		return strconv.Itoa(p.number + 1)
	}
	return ""
}
