package oauth

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

// apps lists the tenant's apps, newest first, or only the one with id when it is not nil.
func (r *Repository) apps(ctx context.Context, id *uuid.UUID) ([]ModeratedApp, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(db).ListApps(ctx, postgres.NullableUUID(id))
	if err != nil {
		return nil, err
	}

	apps := make([]ModeratedApp, 0, len(rows))
	for _, row := range rows {
		status, err := appStatus(row.Status, row.StatusChangedAt.Time, row.StatusReason.String)
		if err != nil {
			return nil, err
		}
		apps = append(apps, ModeratedApp{
			App: App{
				ID:             row.ID.Bytes,
				Name:           row.Name,
				ClientID:       row.ClientID,
				HasSecret:      row.HasSecret,
				Scopes:         scopesFromStrings(row.Scopes),
				RedirectURIs:   row.RedirectUris,
				Status:         status,
				ConnectedUsers: int(row.ConnectedUsers),
				CreatedAt:      row.CreatedAt.Time,
			},
			OwnerID:    row.OwnerUserID.Bytes,
			LastUsedAt: postgres.TimestamptzPointer(row.LastUsedAt),
		})
	}
	return apps, nil
}

func (r *Repository) lockApp(ctx postgres.TxContext, appID uuid.UUID) (storedStatus, ModerationTarget, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return storedStatus{}, ModerationTarget{}, err
	}

	row, err := q.LockApp(ctx, postgres.UUID(appID))
	if errors.Is(err, pgx.ErrNoRows) {
		return storedStatus{}, ModerationTarget{}, errAppNotFound
	}
	if err != nil {
		return storedStatus{}, ModerationTarget{}, err
	}
	return storedStatus{status: row.Status, approvedAt: postgres.TimestamptzPointer(row.ApprovedAt)},
		ModerationTarget{OwnerID: row.OwnerUserID.Bytes, Name: row.Name}, nil
}

func (r *Repository) updateAppStatus(ctx postgres.TxContext, appID uuid.UUID, status storedStatus) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.UpdateAppStatus(ctx, queries.UpdateAppStatusParams{
		ID:              postgres.UUID(appID),
		Status:          status.status,
		ApprovedAt:      postgres.NullableTimestamptz(status.approvedAt),
		StatusReason:    postgres.NullableText(status.reason),
		StatusChangedAt: postgres.NullableTimestamptz(status.changedAt),
	})
}

// revokeAppGrants ends every active grant of the app, then every token in its grants. Revoking the grants first
// takes their locks in the order every grant writer uses and waits out any writer issuing tokens in them; the token
// statement then starts after those writers commit, so it sees and revokes their tokens too.
func (r *Repository) revokeAppGrants(ctx postgres.TxContext, appID uuid.UUID, at time.Time) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	err = q.RevokeAppGrants(ctx, queries.RevokeAppGrantsParams{
		AppID:     postgres.UUID(appID),
		RevokedAt: postgres.Timestamptz(at),
	})
	if err != nil {
		return err
	}
	return q.RevokeAppTokens(ctx, queries.RevokeAppTokensParams{
		AppID:     postgres.UUID(appID),
		RevokedAt: postgres.Timestamptz(at),
	})
}

func (r *Repository) appSuspended(ctx context.Context, appID uuid.UUID) (bool, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return false, err
	}
	return queries.New(db).AppSuspended(ctx, postgres.UUID(appID))
}
