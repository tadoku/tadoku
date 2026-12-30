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
	name      string
	status    AppStatus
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
		Published:        app.Published,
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
			Published:      row.Published,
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

func (r *Repository) publishedApp(ctx context.Context, appID uuid.UUID) (PublishedApp, bool, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return PublishedApp{}, false, err
	}
	row, err := queries.New(db).FindPublishedApp(ctx, postgres.UUID(appID))
	if errors.Is(err, pgx.ErrNoRows) {
		return PublishedApp{}, false, nil
	}
	if err != nil {
		return PublishedApp{}, false, err
	}
	return PublishedApp{
		Name:     row.Name,
		OwnerID:  row.OwnerUserID.Bytes,
		Scopes:   scopesFromStrings(row.Scopes),
		Reviewed: row.Reviewed,
	}, true, nil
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
	status, err := appStatus(row.Status, row.StatusChangedAt.Time, row.StatusReason.String)
	if err != nil {
		return lockedApp{}, err
	}
	return lockedApp{name: row.Name, status: status, hasSecret: row.HasSecret}, nil
}

func (r *Repository) updateAppSettings(
	ctx postgres.TxContext,
	appID uuid.UUID,
	scopes []Scope,
	redirectURIs []string,
	publish bool,
) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.UpdateAppSettings(ctx, queries.UpdateAppSettingsParams{
		ID:           postgres.UUID(appID),
		Scopes:       scopeStrings(scopes),
		RedirectUris: redirectURIs,
		Publish:      publish,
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

func (r *Repository) deleteApp(ctx postgres.TxContext, appID uuid.UUID) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	return q.DeleteApp(ctx, postgres.UUID(appID))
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
			published:      row.Published,
			LogAttribution: &row.AllowLogAttribution,
			AppID:          row.AppID.Bytes,
			AppName:        row.AppName,
			OwnerID:        row.OwnerUserID.Bytes,
			Status:         status,
			Scopes:         scopesFromStrings(row.GrantScopes),
			appScopes:      scopesFromStrings(row.AppScopes),
			ConnectedAt:    row.CreatedAt.Time,
			LastUsedAt:     postgres.TimestamptzPointer(row.LastUsedAt),
		})
	}
	return connections, nil
}

func (r *Repository) allowLogAttribution(ctx postgres.TxContext, userID, appID uuid.UUID) (uuid.UUID, bool, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return uuid.Nil, false, err
	}
	id, err := q.AllowLogAttribution(ctx, queries.AllowLogAttributionParams{
		UserID: postgres.UUID(userID),
		AppID:  postgres.UUID(appID),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, false, nil
	}
	return id.Bytes, err == nil, err
}

// touchGrant sets the grant's last use to at unless it is already after staleBefore.
func (r *Repository) touchGrant(ctx context.Context, grantID uuid.UUID, at, staleBefore time.Time) error {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return err
	}

	return queries.New(db).TouchGrant(ctx, queries.TouchGrantParams{
		ID:          postgres.UUID(grantID),
		UsedAt:      postgres.Timestamptz(at),
		StaleBefore: postgres.Timestamptz(staleBefore),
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
