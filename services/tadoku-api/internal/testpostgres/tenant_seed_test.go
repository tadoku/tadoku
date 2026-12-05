package testpostgres

import (
	"context"
	"errors"
	"slices"
	"testing"

	"github.com/jackc/pgx/v5"
)

const tenantlessSeedKeysSQL = `select i.indexrelid::regclass::text
	from pg_index i
	join pg_attribute a on a.attrelid = i.indrelid
		and a.attname = 'tenant'
	where i.indisunique
		and i.indrelid::regclass::text = any($1)
		and not a.attnum = any((i.indkey::int2[])[0:i.indnkeyatts - 1])
	order by 1`

// TestSeedTablesKeyUniqueIndexesByTenant fails when a table the seeding login may write has a unique index without
// the tenant column. Scenarios seed the same fixture IDs into different tenants, which is safe only when every such
// key includes tenant.
func TestSeedTablesKeyUniqueIndexesByTenant(t *testing.T) {
	t.Parallel()

	db, err := New(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	tenantlessKeys := func(ctx context.Context, tx pgx.Tx) []string {
		t.Helper()
		rows, err := tx.Query(ctx, tenantScopedTablesSQL)
		if err != nil {
			t.Fatal(err)
		}
		tables, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			t.Fatal(err)
		}
		rows, err = tx.Query(ctx, tenantlessSeedKeysSQL, tables)
		if err != nil {
			t.Fatal(err)
		}
		keys, err := pgx.CollectRows(rows, pgx.RowTo[string])
		if err != nil {
			t.Fatal(err)
		}
		return keys
	}

	errRollback := errors.New("roll back the probe table")
	err = pgx.BeginFunc(t.Context(), db.Pool, func(tx pgx.Tx) error {
		if keys := tenantlessKeys(t.Context(), tx); len(keys) != 0 {
			t.Errorf("seedable tables have unique keys without tenant %v; add tenant to the key", keys)
		}

		_, err := tx.Exec(t.Context(), `create table lint_probe (
				tenant text not null default current_setting('tadoku.tenant'),
				id uuid not null,
				code text not null,
				constraint lint_probe_covering unique (id) include (tenant),
				constraint lint_probe_keyed unique (tenant, code)
			);
			alter table lint_probe enable row level security;
			create policy tenant_isolation on lint_probe
				using (tenant = current_setting('tadoku.tenant'))
				with check (tenant = current_setting('tadoku.tenant'))`)
		if err != nil {
			return err
		}
		keys := tenantlessKeys(t.Context(), tx)
		if !slices.Contains(keys, "lint_probe_covering") {
			t.Errorf("unique key that only includes tenant as a payload column not reported; got %v", keys)
		}
		if slices.Contains(keys, "lint_probe_keyed") {
			t.Errorf("unique key on (tenant, code) reported; got %v", keys)
		}
		return errRollback
	})
	if !errors.Is(err, errRollback) {
		t.Fatal(err)
	}
}
