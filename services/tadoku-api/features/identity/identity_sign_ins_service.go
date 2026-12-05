package identity

import (
	"context"
	"math"
	"strconv"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

// ListSignIns lists the user's sign-ins of the retention period, newest first, 20 a page by default and at most 100.
// The caller authorizes the reader and checks that the user exists.
func (s *Service) ListSignIns(ctx context.Context, query ListSignIns) (SignInPage, error) {
	if query.PageSize < 0 {
		return SignInPage{}, errx.NewInvalidInputError("page_size must not be negative")
	}
	if query.Page < 0 {
		return SignInPage{}, errx.NewInvalidInputError("page must not be negative")
	}

	pageSize := min(query.PageSize, 100)
	if pageSize == 0 {
		pageSize = 20
	}
	offset := int32(math.MaxInt32)
	if query.Page <= math.MaxInt32/pageSize {
		offset = int32(query.Page * pageSize)
	}

	cutoff := timex.Now(ctx).Add(-signInRetention)
	page, err := s.repository.listSignIns(ctx, query.UserID, cutoff, int32(pageSize), offset)
	if err != nil {
		return SignInPage{}, err
	}
	if int64(offset)+int64(pageSize) < int64(page.TotalSize) {
		page.NextPageToken = strconv.Itoa(query.Page + 1)
	}
	return page, nil
}
