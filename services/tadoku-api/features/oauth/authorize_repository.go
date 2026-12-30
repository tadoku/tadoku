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

func (r *Repository) findAuthorizeApp(ctx context.Context, clientID string) (authorizeApp, bool, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return authorizeApp{}, false, err
	}
	row, err := queries.New(db).FindAuthorizeApp(ctx, clientID)
	return authorizeAppFromRow(queries.LockAuthorizeAppRow(row), err)
}

// lockAuthorizeApp locks the app row for the rest of the transaction, so consents to one app are counted one at a
// time.
func (r *Repository) lockAuthorizeApp(ctx postgres.TxContext, clientID string) (authorizeApp, bool, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return authorizeApp{}, false, err
	}
	return authorizeAppFromRow(q.LockAuthorizeApp(ctx, clientID))
}

func authorizeAppFromRow(row queries.LockAuthorizeAppRow, err error) (authorizeApp, bool, error) {
	if errors.Is(err, pgx.ErrNoRows) {
		return authorizeApp{}, false, nil
	}
	if err != nil {
		return authorizeApp{}, false, err
	}
	status, err := appStatus(row.Status, time.Time{}, "")
	if err != nil {
		return authorizeApp{}, false, err
	}
	return authorizeApp{
		id:           row.ID.Bytes,
		ownerID:      row.OwnerUserID.Bytes,
		name:         row.Name,
		published:    row.Published,
		status:       status,
		scopes:       scopesFromStrings(row.Scopes),
		redirectURIs: row.RedirectUris,
		hasSecret:    row.HasSecret,
	}, true, nil
}

// findConsent returns the scopes of the user's active grant to the app, nil without one, and how many other users
// have an active grant.
func (r *Repository) findConsent(ctx context.Context, appID, userID uuid.UUID) ([]Scope, int, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return nil, 0, err
	}
	row, err := queries.New(db).FindConsent(ctx, queries.FindConsentParams{
		AppID:  postgres.UUID(appID),
		UserID: postgres.UUID(userID),
	})
	if err != nil {
		return nil, 0, err
	}
	if row.GrantedScopes == nil {
		return nil, int(row.OtherUsers), nil
	}
	return scopesFromStrings(row.GrantedScopes), int(row.OtherUsers), nil
}

func (r *Repository) insertAuthorizationCode(
	ctx postgres.TxContext,
	hash string,
	grantID uuid.UUID,
	request authorizeRequest,
	expiresAt time.Time,
) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	return q.InsertAuthorizationCode(ctx, queries.InsertAuthorizationCodeParams{
		CodeHash:      hash,
		GrantID:       postgres.UUID(grantID),
		RedirectUri:   request.redirectURI,
		CodeChallenge: request.challenge,
		Scopes:        scopeStrings(request.scopes),
		ExpiresAt:     postgres.Timestamptz(expiresAt),
	})
}
