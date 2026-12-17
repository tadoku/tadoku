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

type deviceRow struct {
	hash         string
	clientID     string
	appID        uuid.UUID
	status       string
	scopes       []Scope
	grantID      *uuid.UUID
	interval     time.Duration
	lastPolledAt *time.Time
	expiresAt    time.Time
}

// insertDeviceCode stores a device sign-in and reports false when its user code is already taken.
func (r *Repository) insertDeviceCode(
	ctx context.Context,
	hash, userCode string,
	appID uuid.UUID,
	scopes []Scope,
	expiresAt time.Time,
) (bool, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return false, err
	}
	inserted, err := queries.New(db).InsertDeviceCode(ctx, queries.InsertDeviceCodeParams{
		DeviceCodeHash: hash,
		UserCode:       userCode,
		AppID:          postgres.UUID(appID),
		Scopes:         scopeStrings(scopes),
		ExpiresAt:      postgres.Timestamptz(expiresAt),
	})
	return inserted == 1, err
}

// findDeviceGrant reads, without a lock, the grant an approved device sign-in connected, so a poll can lock that grant
// before the device code. It reports false while the sign-in has no grant or does not exist.
func (r *Repository) findDeviceGrant(ctx context.Context, hash string) (uuid.UUID, bool, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return uuid.Nil, false, err
	}
	grantID, err := queries.New(db).FindDeviceGrant(ctx, hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return uuid.Nil, false, nil
	}
	return grantID.Bytes, err == nil && grantID.Valid, err
}

// findDeviceCode reads a device sign-in by its user code without a lock, to find the app to lock first.
func (r *Repository) findDeviceCode(ctx context.Context, userCode string) (deviceRow, bool, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return deviceRow{}, false, err
	}
	row, err := queries.New(db).FindDeviceCode(ctx, userCode)
	if errors.Is(err, pgx.ErrNoRows) {
		return deviceRow{}, false, nil
	}
	return deviceRow{
		clientID:  row.ClientID,
		status:    row.Status,
		scopes:    scopesFromStrings(row.Scopes),
		expiresAt: row.ExpiresAt.Time,
	}, err == nil, err
}

func (r *Repository) lockDeviceCodeByUserCode(ctx postgres.TxContext, userCode string) (deviceRow, bool, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return deviceRow{}, false, err
	}
	row, err := q.LockDeviceCodeByUserCode(ctx, userCode)
	if errors.Is(err, pgx.ErrNoRows) {
		return deviceRow{}, false, nil
	}
	return deviceRow{
		hash:      row.DeviceCodeHash,
		appID:     row.AppID.Bytes,
		status:    row.Status,
		scopes:    scopesFromStrings(row.Scopes),
		expiresAt: row.ExpiresAt.Time,
	}, err == nil, err
}

func (r *Repository) lockDeviceCode(ctx postgres.TxContext, hash string) (deviceRow, bool, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return deviceRow{}, false, err
	}
	row, err := q.LockDeviceCode(ctx, hash)
	if errors.Is(err, pgx.ErrNoRows) {
		return deviceRow{}, false, nil
	}
	if err != nil {
		return deviceRow{}, false, err
	}
	device := deviceRow{
		hash:      hash,
		appID:     row.AppID.Bytes,
		status:    row.Status,
		scopes:    scopesFromStrings(row.Scopes),
		interval:  time.Duration(row.IntervalSeconds) * time.Second,
		expiresAt: row.ExpiresAt.Time,
	}
	if row.GrantID.Valid {
		grantID := uuid.UUID(row.GrantID.Bytes)
		device.grantID = &grantID
	}
	if row.LastPolledAt.Valid {
		device.lastPolledAt = &row.LastPolledAt.Time
	}
	return device, true, nil
}

func (r *Repository) pollDeviceCode(ctx postgres.TxContext, hash string, at time.Time, interval time.Duration) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	return q.PollDeviceCode(ctx, queries.PollDeviceCodeParams{
		DeviceCodeHash:  hash,
		LastPolledAt:    postgres.Timestamptz(at),
		IntervalSeconds: int32(interval / time.Second),
	})
}

func (r *Repository) decideDeviceCode(ctx postgres.TxContext, hash, status string, grantID *uuid.UUID) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	params := queries.DecideDeviceCodeParams{DeviceCodeHash: hash, Status: status}
	if grantID != nil {
		params.GrantID = postgres.UUID(*grantID)
	}
	return q.DecideDeviceCode(ctx, params)
}
