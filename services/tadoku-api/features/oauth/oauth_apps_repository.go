package oauth

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type lockedApp struct {
	active    bool
	hasSecret bool
}

// lockOwnedAppCount serializes app creation per owner for the rest of the transaction.
func (r *Repository) lockOwnedAppCount(ctx postgres.TxContext, ownerID uuid.UUID) (int64, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return 0, err
	}

	if err := q.LockAppOwner(ctx, postgres.UUID(ownerID)); err != nil {
		return 0, err
	}
	return q.CountOwnedApps(ctx, postgres.UUID(ownerID))
}

func (r *Repository) insertApp(ctx postgres.TxContext, ownerID uuid.UUID, app App, secretHash *string) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.InsertApp(ctx, queries.InsertAppParams{
		ID:               postgres.UUID(app.ID),
		OwnerUserID:      postgres.UUID(ownerID),
		Name:             app.Name,
		ClientID:         app.ClientID,
		ClientSecretHash: postgres.NullableText(secretHash),
		Scopes:           scopeStrings(app.Scopes),
		RedirectUris:     app.RedirectURIs,
		CreatedAt:        postgres.Timestamptz(app.CreatedAt),
	})
}

// ownedApps lists the owner's apps, newest first, or only the one with id when it is not nil.
func (r *Repository) ownedApps(ctx context.Context, ownerID uuid.UUID, id *uuid.UUID) ([]App, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(db).ListOwnedApps(ctx, queries.ListOwnedAppsParams{
		OwnerUserID: postgres.UUID(ownerID),
		ID:          postgres.NullableUUID(id),
	})
	if err != nil {
		return nil, err
	}

	apps := make([]App, 0, len(rows))
	for _, row := range rows {
		status, err := appStatus(row.Status, row.StatusChangedAt.Time, row.StatusReason.String)
		if err != nil {
			return nil, err
		}
		apps = append(apps, App{
			ID:             row.ID.Bytes,
			Name:           row.Name,
			ClientID:       row.ClientID,
			HasSecret:      row.HasSecret,
			Scopes:         scopesFromStrings(row.Scopes),
			RedirectURIs:   row.RedirectUris,
			Status:         status,
			ConnectedUsers: int(row.ConnectedUsers),
			CreatedAt:      row.CreatedAt.Time,
		})
	}
	return apps, nil
}

func (r *Repository) lockOwnedApp(ctx postgres.TxContext, ownerID, appID uuid.UUID) (lockedApp, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return lockedApp{}, err
	}

	row, err := q.LockOwnedApp(ctx, queries.LockOwnedAppParams{
		OwnerUserID: postgres.UUID(ownerID),
		ID:          postgres.UUID(appID),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return lockedApp{}, errAppNotFound
	}
	if err != nil {
		return lockedApp{}, err
	}
	active := row.Status == "needs_review" || row.Status == "approved"
	return lockedApp{active: active, hasSecret: row.HasSecret}, nil
}

func (r *Repository) updateAppSettings(
	ctx postgres.TxContext,
	appID uuid.UUID,
	scopes []Scope,
	redirectURIs []string,
) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.UpdateAppSettings(ctx, queries.UpdateAppSettingsParams{
		ID:           postgres.UUID(appID),
		Scopes:       scopeStrings(scopes),
		RedirectUris: redirectURIs,
	})
}

func (r *Repository) updateAppSecret(ctx postgres.TxContext, appID uuid.UUID, hash string) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.UpdateAppSecret(ctx, queries.UpdateAppSecretParams{
		ID:               postgres.UUID(appID),
		ClientSecretHash: postgres.NullableText(&hash),
	})
}

func (r *Repository) deleteOwnedApp(ctx postgres.TxContext, ownerID, appID uuid.UUID) (string, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return "", err
	}

	name, err := q.DeleteOwnedApp(ctx, queries.DeleteOwnedAppParams{
		OwnerUserID: postgres.UUID(ownerID),
		ID:          postgres.UUID(appID),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return "", errAppNotFound
	}
	return name, err
}

func (r *Repository) connections(ctx context.Context, userID uuid.UUID) ([]Connection, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(db).ListConnections(ctx, postgres.UUID(userID))
	if err != nil {
		return nil, err
	}

	connections := make([]Connection, 0, len(rows))
	for _, row := range rows {
		status, err := appStatus(row.Status, row.StatusChangedAt.Time, row.StatusReason.String)
		if err != nil {
			return nil, err
		}
		connections = append(connections, Connection{
			AppID:       row.AppID.Bytes,
			AppName:     row.AppName,
			OwnerID:     row.OwnerUserID.Bytes,
			Status:      status,
			Scopes:      effectiveScopes(scopesFromStrings(row.GrantScopes), scopesFromStrings(row.AppScopes)),
			ConnectedAt: row.CreatedAt.Time,
			LastUsedAt:  postgres.TimestamptzPointer(row.LastUsedAt),
		})
	}
	return connections, nil
}

// touchGrant records a use of the grant at most once a minute, so a busy app does not write on every request.
func (r *Repository) touchGrant(ctx context.Context, grantID uuid.UUID, at time.Time) error {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return err
	}

	return queries.New(db).TouchGrant(ctx, queries.TouchGrantParams{
		ID:     postgres.UUID(grantID),
		UsedAt: postgres.Timestamptz(at),
	})
}

func appStatus(status string, changedAt time.Time, reason string) (AppStatus, error) {
	switch status {
	case "needs_review":
		return AppNeedsReview{}, nil
	case "approved":
		return AppApproved{}, nil
	case "suspended":
		return AppSuspended{At: changedAt, Reason: reason}, nil
	case "rejected":
		return AppRejected{At: changedAt, Reason: reason}, nil
	}
	return nil, fmt.Errorf("unknown app status %q", status)
}
