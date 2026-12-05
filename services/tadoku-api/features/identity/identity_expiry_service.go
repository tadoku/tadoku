package identity

import (
	"context"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

const (
	expiryBatchSize      = 100
	signInRetention      = 90 * 24 * time.Hour
	signInPurgeBatchSize = 5000
)

type Expiry struct{ repository *Repository }

func NewExpiry(repository *Repository) *Expiry { return &Expiry{repository: repository} }

// RemoveExpired requires a tenant context. Ending ctx stops it between batches and leaves the remaining rows for the
// next call; a lock held by a concurrent request also defers that row to the next call.
func (e *Expiry) RemoveExpired(ctx context.Context) error {
	now := timex.Now(ctx)
	for {
		if err := ctx.Err(); err != nil {
			return err
		}

		sessions, recoveryTokens, err := e.repository.deleteExpiredCredentials(ctx, now, expiryBatchSize)
		if err != nil {
			return err
		}
		if sessions < expiryBatchSize && recoveryTokens < expiryBatchSize {
			return nil
		}
	}
}

// PurgeSignIns requires a tenant context. It deletes at most one batch of sign-ins older than the retention period,
// skipping rows a concurrent transaction holds; call it again on the next run for any remainder.
func (e *Expiry) PurgeSignIns(ctx context.Context) error {
	return e.repository.purgeSignIns(ctx, timex.Now(ctx).Add(-signInRetention), signInPurgeBatchSize)
}
