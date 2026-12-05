package jobqueue

import (
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func TestOutcomeRejectsNonPositiveID(t *testing.T) {
	queue := NewService(nil)
	for _, id := range []int64{0, -1} {
		_, err := queue.Outcome(t.Context(), id)
		if errx.KindOf(err) != errx.InvalidInput || err.Error() != "job ID must be positive" {
			t.Errorf("id %d: error = %v, want invalid input %q", id, err, "job ID must be positive")
		}
	}
}
