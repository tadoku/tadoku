package jobqueue

import (
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

func TestOutcomeReturnsNotFoundForMissingJob(t *testing.T) {
	db := jobTestDB(t)
	repo := NewRepository(db.Pool)
	ctx := tenant.WithKey(t.Context(), tenant.Production())

	_, err := repo.Outcome(ctx, 1)
	if errx.KindOf(err) != errx.NotFound || err.Error() != "job not found" {
		t.Fatalf("error = %v, want not found %q", err, "job not found")
	}
}
