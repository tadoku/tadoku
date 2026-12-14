package oauth

import (
	"errors"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	valkeygo "github.com/valkey-io/valkey-go"
)

type unusedValkey struct{ valkeygo.Client }

func TestChargeRequiresTenant(t *testing.T) {
	t.Parallel()

	limited, retryAfter, err := NewThrottle(unusedValkey{}, time.Second).charge(t.Context())
	if limited || retryAfter != 0 || errx.KindOf(err) != errx.Unavailable || !errors.Is(err, postgres.ErrNoTenant) {
		t.Errorf(
			"charge without tenant = (%v, %v, %v), want (false, 0, unavailable wrapping %v)",
			limited,
			retryAfter,
			err,
			postgres.ErrNoTenant,
		)
	}
}
