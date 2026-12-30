package oauth

import (
	"context"
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type Repository struct{ pool *pgxpool.Pool }

func NewRepository(pool *pgxpool.Pool) *Repository { return &Repository{pool: pool} }

type lockedGrant struct {
	id     uuid.UUID
	active bool
	scopes []Scope
}

func (r *Repository) queries(ctx postgres.TxContext) (*queries.Queries, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return nil, err
	}
	return queries.New(db), nil
}

func (r *Repository) insertDevelopmentApp(
	ctx postgres.TxContext,
	id, ownerID uuid.UUID,
	clientID string,
	scopes []Scope,
	at time.Time,
) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.InsertDevelopmentApp(ctx, queries.InsertDevelopmentAppParams{
		ID:          postgres.UUID(id),
		OwnerUserID: postgres.UUID(ownerID),
		ClientID:    clientID,
		Scopes:      scopeStrings(scopes),
		CreatedAt:   postgres.Timestamptz(at),
	})
}

func (r *Repository) findLiveAppScopes(ctx postgres.TxContext, id uuid.UUID) ([]Scope, bool, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, false, err
	}

	scopes, err := q.FindLiveAppScopes(ctx, postgres.UUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, false, nil
	}
	if err != nil {
		return nil, false, err
	}
	return scopesFromStrings(scopes), true, nil
}

func (r *Repository) lockGrant(ctx postgres.TxContext, userID, appID uuid.UUID) (lockedGrant, bool, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return lockedGrant{}, false, err
	}

	row, err := q.LockGrant(ctx, queries.LockGrantParams{UserID: postgres.UUID(userID), AppID: postgres.UUID(appID)})
	if errors.Is(err, pgx.ErrNoRows) {
		return lockedGrant{}, false, nil
	}
	if err != nil {
		return lockedGrant{}, false, err
	}
	grant := lockedGrant{
		id:     row.ID.Bytes,
		active: row.State == "active",
		scopes: scopesFromStrings(row.Scopes),
	}
	return grant, true, nil
}

func (r *Repository) deleteGrant(ctx postgres.TxContext, id uuid.UUID) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	return q.DeleteGrant(ctx, postgres.UUID(id))
}

func (r *Repository) insertGrant(
	ctx postgres.TxContext,
	id, userID, appID uuid.UUID,
	scopes []Scope,
	at time.Time,
) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.InsertGrant(ctx, queries.InsertGrantParams{
		ID:        postgres.UUID(id),
		UserID:    postgres.UUID(userID),
		AppID:     postgres.UUID(appID),
		Scopes:    scopeStrings(scopes),
		CreatedAt: postgres.Timestamptz(at),
	})
}

func (r *Repository) updateGrantScopes(ctx postgres.TxContext, id uuid.UUID, scopes []Scope) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	return q.UpdateGrantScopes(ctx, queries.UpdateGrantScopesParams{
		ID:     postgres.UUID(id),
		Scopes: scopeStrings(scopes),
	})
}

func (r *Repository) insertAccessToken(
	ctx postgres.TxContext,
	token IssuedToken,
	lineageID uuid.UUID,
	hash string,
	at time.Time,
) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.InsertAccessToken(ctx, queries.InsertAccessTokenParams{
		ID:        postgres.UUID(token.ID),
		GrantID:   postgres.UUID(token.GrantID),
		LineageID: postgres.UUID(lineageID),
		TokenHash: hash,
		Scopes:    scopeStrings(token.Scopes),
		CreatedAt: postgres.Timestamptz(at),
		ExpiresAt: postgres.Timestamptz(token.ExpiresAt),
	})
}

func (r *Repository) lockTokenGrant(ctx postgres.TxContext, tokenID uuid.UUID) (RevokedGrant, bool, bool, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return RevokedGrant{}, false, false, err
	}

	row, err := q.LockTokenGrant(ctx, postgres.UUID(tokenID))
	if errors.Is(err, pgx.ErrNoRows) {
		return RevokedGrant{}, false, false, nil
	}
	if err != nil {
		return RevokedGrant{}, false, false, err
	}
	grant := RevokedGrant{ID: row.ID.Bytes, UserID: row.UserID.Bytes, AppID: row.AppID.Bytes}
	return grant, row.State == "active", true, nil
}

func (r *Repository) revokeGrant(ctx postgres.TxContext, id uuid.UUID, at time.Time) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.RevokeGrant(ctx, queries.RevokeGrantParams{
		GrantID:   postgres.UUID(id),
		RevokedAt: postgres.Timestamptz(at),
	})
}

// revokeUserGrants ends every active grant of the user, locking them in id order, and returns them.
func (r *Repository) revokeUserGrants(ctx postgres.TxContext, userID uuid.UUID, at time.Time) ([]EndedGrant, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}

	rows, err := q.RevokeUserGrants(ctx, queries.RevokeUserGrantsParams{
		UserID:    postgres.UUID(userID),
		RevokedAt: postgres.Timestamptz(at),
	})
	if err != nil {
		return nil, err
	}
	ended := make([]EndedGrant, 0, len(rows))
	for _, row := range rows {
		ended = append(ended, EndedGrant{GrantID: row.ID.Bytes, UserID: userID, AppID: row.AppID.Bytes})
	}
	return ended, nil
}

// revokeUserTokens revokes every live token in the user's grants.
func (r *Repository) revokeUserTokens(ctx postgres.TxContext, userID uuid.UUID, at time.Time) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	return q.RevokeUserTokens(ctx, queries.RevokeUserTokensParams{
		UserID:    postgres.UUID(userID),
		RevokedAt: postgres.Timestamptz(at),
	})
}

// findLiveAccessToken reads without a lock: a revocation that commits after the read ends the token on the next
// request, and only the grant's last use is written from the result.
func (r *Repository) findLiveAccessToken(ctx context.Context, hash string, at time.Time) (liveToken, bool, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return liveToken{}, false, err
	}

	row, err := queries.New(db).FindLiveAccessToken(ctx, queries.FindLiveAccessTokenParams{
		TokenHash: hash,
		Now:       postgres.Timestamptz(at),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return liveToken{}, false, nil
	}
	if err != nil {
		return liveToken{}, false, err
	}

	return liveToken{
		grantID: row.GrantID.Bytes,
		token: AccessToken{
			ID:        row.ID.Bytes,
			UserID:    row.UserID.Bytes,
			AppID:     row.AppID.Bytes,
			Scopes:    scopesFromStrings(row.Scopes),
			Suspended: row.Suspended,
		},
		grantScopes: scopesFromStrings(row.GrantScopes),
		appScopes:   scopesFromStrings(row.AppScopes),
	}, true, nil
}

// liveToken is a live access token with its grant and the scopes its grant and its app allow now.
type liveToken struct {
	grantID     uuid.UUID
	token       AccessToken
	grantScopes []Scope
	appScopes   []Scope
}

func scopeStrings(scopes []Scope) []string {
	result := make([]string, 0, len(scopes))
	for _, scope := range scopes {
		result = append(result, string(scope))
	}
	return result
}

func scopesFromStrings(values []string) []Scope {
	result := make([]Scope, 0, len(values))
	for _, value := range values {
		result = append(result, Scope(value))
	}
	return result
}

func (r *Repository) purgeExpiredTokens(ctx context.Context, cutoff time.Time, limit int32) error {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return err
	}
	return queries.New(db).PurgeExpiredTokens(ctx, queries.PurgeExpiredTokensParams{
		Cutoff:    postgres.Timestamptz(cutoff),
		BatchSize: limit,
	})
}

func (r *Repository) purgeExpiredAuthorizationCodes(ctx context.Context, cutoff time.Time, limit int32) error {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return err
	}
	return queries.New(db).PurgeExpiredAuthorizationCodes(ctx, queries.PurgeExpiredAuthorizationCodesParams{
		Cutoff:    postgres.Timestamptz(cutoff),
		BatchSize: limit,
	})
}

func (r *Repository) purgeExpiredDeviceCodes(ctx context.Context, cutoff time.Time, limit int32) error {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return err
	}
	return queries.New(db).PurgeExpiredDeviceCodes(ctx, queries.PurgeExpiredDeviceCodesParams{
		Cutoff:    postgres.Timestamptz(cutoff),
		BatchSize: limit,
	})
}
