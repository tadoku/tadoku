package postgres

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
)

// HoldLock runs work while a transaction holds the advisory lock named key, so callers holding the same key run one
// at a time across processes. The transaction has a connection of its own, so work may span provider calls and open
// its own transactions on pool without holding a connection that a waiting caller needs. A transaction-scoped lock
// stays safe behind PgBouncer's transaction pooling; closing the connection releases it.
func HoldLock(ctx context.Context, pool *pgxpool.Pool, key string, work func() error) error {
	conn, err := pgx.ConnectConfig(ctx, pool.Config().ConnConfig)
	if err != nil {
		return classify(fmt.Errorf("postgres: connect for lock: %w", err))
	}
	defer conn.Close(context.WithoutCancel(ctx))
	tx, err := conn.Begin(ctx)
	if err != nil {
		return classify(fmt.Errorf("postgres: begin lock: %w", err))
	}
	if _, err := tx.Exec(ctx, "select pg_advisory_xact_lock(hashtextextended($1, 0))", key); err != nil {
		return classify(fmt.Errorf("postgres: take lock: %w", err))
	}
	return work()
}
