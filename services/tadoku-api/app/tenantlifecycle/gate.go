package tenantlifecycle

import (
	"context"
	"errors"
	"fmt"

	"github.com/jackc/pgx/v5"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/tenantlifecycle"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/fliptmanagement"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

// ResetWebv3Gate runs with the gate API and worker stopped. Only success for the
// whole set admits traffic. A later attempt always starts again at slot one.
// The set shares a lock because every namespace writes to the same Flipt revision.
func (app *Application) ResetWebv3Gate(
	ctx context.Context, features []fliptmanagement.Resource, seed func(context.Context, tenant.TestKey) error,
) error {
	gate, err := tenant.ParseDeployment("webv3-gate")
	if err != nil {
		return err
	}
	if !gate.IsGate() || seed == nil {
		return errors.New("gate reset requires fixed test tenants and a fixture seed")
	}

	return postgres.HoldLock(ctx, app.pool, "webv3-gate-reset", func() error {
		for _, slot := range gate.Keys() {
			key, err := tenant.ParseTestTenant(slot.String())
			if err != nil {
				return err
			}
			err = app.exclusive(ctx, key, func() error {
				if err := app.requireIdleGate(ctx, key); err != nil {
					return err
				}
				if err := app.teardown(ctx, key); err != nil {
					return err
				}
				if err := app.provision(ctx, key, features, true); err != nil {
					return err
				}
				return seed(ctx, key)
			})
			if err != nil {
				return fmt.Errorf("reset %s: %w", key, err)
			}
		}
		return nil
	})
}

func (app *Application) requireIdleGate(ctx context.Context, key tenant.TestKey) error {
	return app.registry(ctx, key, true, func(ctx postgres.TxContext, q *queries.Queries) error {
		_, err := q.TenantKind(ctx, key.String())
		if errors.Is(err, pgx.ErrNoRows) {
			return nil
		}
		if err != nil {
			return err
		}
		isolated, err := q.HasWorkerOverride(ctx, key.String())
		if err != nil {
			return err
		}
		if !isolated {
			return errors.New("refusing to reset tenant without a dedicated worker")
		}

		active, err := q.GateHasActiveClaim(ctx, queries.GateHasActiveClaimParams{
			Tenant: key.String(), Now: postgres.Timestamptz(timex.Now(ctx)),
		})
		if err != nil {
			return err
		}
		if active {
			return errors.New("worker still has an active claim")
		}
		return nil
	})
}
