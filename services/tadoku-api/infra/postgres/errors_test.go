package postgres_test

import (
	"errors"
	"fmt"
	"testing"

	"github.com/jackc/pgerrcode"
	"github.com/jackc/pgx/v5/pgconn"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

func TestIsUniqueViolation(t *testing.T) {
	tests := []struct {
		name string
		err  error
		want bool
	}{
		{name: "wrapped unique violation", err: fmt.Errorf("create: %w", &pgconn.PgError{Code: pgerrcode.UniqueViolation}), want: true},
		{name: "other postgres error", err: &pgconn.PgError{Code: pgerrcode.CheckViolation}, want: false},
		{name: "plain error", err: errors.New("boom"), want: false},
		{name: "nil", err: nil, want: false},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			if got := postgres.IsUniqueViolation(test.err); got != test.want {
				t.Errorf("IsUniqueViolation()=%v, want %v", got, test.want)
			}
		})
	}
}

func TestUnstorableTextIsInvalidInput(t *testing.T) {
	db := openPool(t)
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	const jsonTextSQL = `select $1::jsonb ->> 'a'`

	for _, test := range []struct {
		name, query, argument, code string
	}{
		{"NUL", "select $1::text", "a\x00", pgerrcode.CharacterNotInRepertoire},
		{"invalid UTF-8", "select $1::text", "a\xff", pgerrcode.CharacterNotInRepertoire},
		{"escaped NUL in jsonb", jsonTextSQL, `{"a":"\u0000"}`, pgerrcode.UntranslatableCharacter},
	} {
		t.Run(test.name, func(t *testing.T) {
			var pgError *pgconn.PgError
			err := db.QueryRow(ctx, test.query, test.argument).Scan(new(string))
			if !errors.As(err, &pgError) || pgError.Code != test.code {
				t.Fatalf("PostgreSQL error=%v, want SQLSTATE %s", err, test.code)
			}

			executor, err := postgres.Executor(ctx, db)
			if err != nil {
				t.Fatal(err)
			}
			err = executor.QueryRow(ctx, test.query, test.argument).Scan(new(string))

			if errx.KindOf(err) != errx.InvalidInput {
				t.Errorf("error=%v kind=%v, want invalid input", err, errx.KindOf(err))
			}
		})
	}
}
