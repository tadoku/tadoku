package identity

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

// The caller authorizes the reader and checks that the user exists.
func (s *Service) ListSignIns(ctx context.Context, query ListSignIns) (SignInPage, error) {
	cutoff := timex.Now(ctx).Add(-signInRetention)
	page, err := s.repository.listSignIns(ctx, query.UserID, cutoff, int32(query.Page.Size()), query.Page.Offset32())
	if err != nil {
		return SignInPage{}, err
	}
	page.NextPageToken = query.Page.NextToken(page.TotalSize)
	return page, nil
}
