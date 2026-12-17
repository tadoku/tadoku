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

type clientRow struct {
	appID      uuid.UUID
	ownerID    uuid.UUID
	status     AppStatus
	scopes     []Scope
	secretHash *string
}

type codeRow struct {
	grantID     uuid.UUID
	redirectURI string
	challenge   string
	scopes      []Scope
	expiresAt   time.Time
	usedAt      *time.Time
	lineageID   uuid.UUID
}

type tokenRow struct {
	id, grantID, lineageID uuid.UUID
	refresh                bool
	scopes                 []Scope
	expiresAt              time.Time
	usedAt, revokedAt      *time.Time
}

type grantLock struct {
	appID     uuid.UUID
	userID    uuid.UUID
	revoked   bool
	scopes    []Scope
	appStatus AppStatus
	appScopes []Scope
}

func (r *Repository) findClient(ctx context.Context, clientID string) (clientRow, bool, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return clientRow{}, false, err
	}
	row, err := queries.New(db).FindClient(ctx, clientID)
	if errors.Is(err, pgx.ErrNoRows) {
		return clientRow{}, false, nil
	}
	if err != nil {
		return clientRow{}, false, err
	}
	status, err := appStatus(row.Status, time.Time{}, "")
	if err != nil {
		return clientRow{}, false, err
	}
	found := clientRow{
		appID:   row.ID.Bytes,
		ownerID: row.OwnerUserID.Bytes,
		status:  status,
		scopes:  scopesFromStrings(row.Scopes),
	}
	if row.ClientSecretHash.Valid {
		found.secretHash = &row.ClientSecretHash.String
	}
	return found, true, nil
}

func (r *Repository) findAuthorizationCode(ctx postgres.TxContext, hash string) (codeRow, bool, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return codeRow{}, false, err
	}
	row, err := q.FindAuthorizationCode(ctx, hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return codeRow{}, false, nil
	}
	if err != nil {
		return codeRow{}, false, err
	}
	return codeRow{
		grantID:     row.GrantID.Bytes,
		redirectURI: row.RedirectUri,
		challenge:   row.CodeChallenge,
		scopes:      scopesFromStrings(row.Scopes),
		expiresAt:   row.ExpiresAt.Time,
		usedAt:      postgres.TimestamptzPointer(row.UsedAt),
		lineageID:   row.LineageID.Bytes,
	}, true, nil
}

// lockGrantByID locks the grant row, which every writer of the grant's codes and tokens locks first. A grant deleted
// since its code or token was read is errGrantEnded.
func (r *Repository) lockGrantByID(ctx postgres.TxContext, grantID uuid.UUID) (grantLock, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return grantLock{}, err
	}
	row, err := q.LockGrantByID(ctx, postgres.UUID(grantID))
	if errors.Is(err, pgx.ErrNoRows) {
		return grantLock{}, errGrantEnded
	}
	if err != nil {
		return grantLock{}, err
	}
	status, err := appStatus(row.Status, time.Time{}, "")
	if err != nil {
		return grantLock{}, err
	}
	return grantLock{
		appID:     row.AppID.Bytes,
		userID:    row.UserID.Bytes,
		revoked:   row.State == "revoked",
		scopes:    scopesFromStrings(row.Scopes),
		appStatus: status,
		appScopes: scopesFromStrings(row.AppScopes),
	}, nil
}

func (r *Repository) useAuthorizationCode(
	ctx postgres.TxContext,
	hash string,
	lineageID uuid.UUID,
	at time.Time,
) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	return q.UseAuthorizationCode(ctx, queries.UseAuthorizationCodeParams{
		UsedAt:    postgres.Timestamptz(at),
		LineageID: postgres.UUID(lineageID),
		CodeHash:  hash,
	})
}

// revokeLineage revokes every live token of the lineage except keep, when keep is set.
func (r *Repository) revokeLineage(
	ctx postgres.TxContext,
	grantID, lineageID uuid.UUID,
	keep *uuid.UUID,
	at time.Time,
) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	return q.RevokeLineage(ctx, queries.RevokeLineageParams{
		RevokedAt: postgres.Timestamptz(at),
		GrantID:   postgres.UUID(grantID),
		LineageID: postgres.UUID(lineageID),
		KeepID:    postgres.NullableUUID(keep),
	})
}

func (r *Repository) insertToken(ctx postgres.TxContext, token issuedToken) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	return q.InsertToken(ctx, queries.InsertTokenParams{
		ID:        postgres.UUID(token.id),
		GrantID:   postgres.UUID(token.grantID),
		LineageID: postgres.UUID(token.lineageID),
		Kind:      token.kind,
		TokenHash: tokenHash(token.secret),
		Scopes:    scopeStrings(token.scopes),
		CreatedAt: postgres.Timestamptz(token.createdAt),
		ExpiresAt: postgres.Timestamptz(token.expiresAt),
	})
}

func (r *Repository) findToken(ctx context.Context, hash string) (tokenRow, bool, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return tokenRow{}, false, err
	}
	row, err := queries.New(db).FindToken(ctx, hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return tokenRow{}, false, nil
	}
	if err != nil {
		return tokenRow{}, false, err
	}
	return tokenRow{
		id:        row.ID.Bytes,
		grantID:   row.GrantID.Bytes,
		lineageID: row.LineageID.Bytes,
		refresh:   row.Kind == "refresh",
		scopes:    scopesFromStrings(row.Scopes),
		expiresAt: row.ExpiresAt.Time,
		usedAt:    postgres.TimestamptzPointer(row.UsedAt),
		revokedAt: postgres.TimestamptzPointer(row.RevokedAt),
	}, true, nil
}

// useRefreshToken records a refresh token's first use; a later use inside its grace window keeps that time.
func (r *Repository) useRefreshToken(ctx postgres.TxContext, grantID, id uuid.UUID, at time.Time) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	return q.UseRefreshToken(ctx, queries.UseRefreshTokenParams{
		UsedAt:  postgres.Timestamptz(at),
		GrantID: postgres.UUID(grantID),
		ID:      postgres.UUID(id),
	})
}
