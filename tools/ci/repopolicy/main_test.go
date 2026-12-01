package main

import (
	"go/parser"
	"go/token"
	"slices"
	"strings"
	"testing"
)

const fixtureHeader = `package pages

import (
	"context"
	"time"
	pg "github.com/jackc/pgx/v5/pgtype"

	guuid "github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	pagesdb "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/pages"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	other "github.com/tadoku/tadoku/services/tadoku-api/internal/other"
)

type Repository struct{ db *pgxpool.Pool }

func (r *Repository) queries(ctx context.Context) (*pagesdb.Queries, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	return pagesdb.New(executor), nil
}
`

func TestAnalyze(t *testing.T) {
	cases := []struct {
		name   string
		source string
		want   []string
	}{
		{
			name: "one aliased inline query with row mapping loop",
			source: `
func (r *Repository) List(ctx context.Context, executor postgres.DBTX) ([]string, error) {
	rows, err := pagesdb.New(executor).ListPages(ctx)
	if err != nil {
		return nil, err
	}
	var ids []string
	for _, row := range rows {
		ids = append(ids, row.ID.String())
	}
	other.New(executor).Unrelated(ctx)
	_ = guuid.MustParse("00000000-0000-0000-0000-000000000000")
	return ids, nil
}`,
		},
		{
			name: "primitive timestamp conversion",
			source: `
func timestamp(value time.Time) pg.Timestamptz {
	return pg.Timestamptz{Time: value.UTC(), Valid: true}
}`,
			want: []string{"primitive-conversion"},
		},
		{
			name: "nullable primitive conversion",
			source: `
func text(value pg.Text) *string {
	if !value.Valid { return nil }
	return &value.String
}`,
			want: []string{"primitive-conversion"},
		},
		{
			name: "UUID slice conversion",
			source: `
func ids(values []pg.UUID) []guuid.UUID {
	result := make([]guuid.UUID, len(values))
	for i, value := range values { result[i] = value.Bytes }
	return result
}`,
			want: []string{"primitive-conversion"},
		},
		{
			name: "domain row mappings remain local",
			source: `
func page(row pagesdb.Page) Page { return Page{ID: row.ID.Bytes} }
func status(value pg.Text) Status { return Status(value.String) }
func storedStatus(value Status) pg.Text { return pg.Text{String: string(value), Valid: true} }
func createdAt(row pagesdb.Page) pg.Timestamptz { return row.CreatedAt }
`,
		},
		{
			name:   "primitive helper without postgres types",
			source: `func trimmed(value string) string { return value }`,
		},
		{
			name: "two inline queries",
			source: `
func (r *Repository) Create(ctx context.Context, executor postgres.DBTX) error {
	if err := pagesdb.New(executor).CreatePage(ctx); err != nil {
		return err
	}
	return pagesdb.New(executor).CreatePageContent(ctx)
}`,
			want: []string{"single-statement"},
		},
		{
			name: "one query through local variable",
			source: `
func (r *Repository) Find(ctx context.Context, executor postgres.DBTX) error {
	q := pagesdb.New(executor)
	_, err := q.FindPage(ctx)
	return err
}`,
		},
		{
			name: "two queries through local variable",
			source: `
func (r *Repository) Find(ctx context.Context, executor postgres.DBTX) error {
	var q = pagesdb.New(executor)
	if _, err := q.FindPage(ctx); err != nil {
		return err
	}
	_, err := q.FindPageContent(ctx)
	return err
}`,
			want: []string{"single-statement"},
		},
		{
			name: "one query through helper",
			source: `
func (r *Repository) Find(ctx context.Context) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	_, err = q.FindPage(ctx)
	return err
}`,
		},
		{
			name: "two queries through helper",
			source: `
func (r *Repository) Find(ctx context.Context) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	if _, err := q.FindPage(ctx); err != nil {
		return err
	}
	return q.TouchPage(ctx)
}`,
			want: []string{"single-statement"},
		},
		{
			name: "query in loop",
			source: `
func (r *Repository) CreateAll(ctx context.Context, executor postgres.DBTX, ids []string) error {
	q := pagesdb.New(executor)
	for range ids {
		if err := q.CreatePage(ctx); err != nil {
			return err
		}
	}
	return nil
}`,
			want: []string{"single-statement"},
		},
		{
			name: "queries in exclusive branches",
			source: `
func (r *Repository) Save(ctx context.Context, executor postgres.DBTX, create bool) error {
	if create {
		return pagesdb.New(executor).CreatePage(ctx)
	}
	return pagesdb.New(executor).UpdatePage(ctx)
}`,
			want: []string{"single-statement"},
		},
		{
			name: "one direct executor statement",
			source: `
func (r *Repository) Touch(ctx context.Context, executor postgres.DBTX) error {
	_, err := executor.Exec(ctx, "select 1")
	return err
}`,
		},
		{
			name: "direct executor statement and query",
			source: `
func (r *Repository) Touch(ctx context.Context, executor postgres.DBTX) error {
	if err := executor.QueryRow(ctx, "select 1").Scan(); err != nil {
		return err
	}
	return pagesdb.New(executor).TouchPage(ctx)
}`,
			want: []string{"single-statement"},
		},
		{
			name: "statement then receiver method that issues a statement",
			source: `
func (r *Repository) FindForUpdate(ctx context.Context, executor postgres.DBTX) error {
	if err := pagesdb.New(executor).LockPage(ctx); err != nil {
		return err
	}
	return r.Find(ctx, executor)
}
func (r *Repository) Find(ctx context.Context, executor postgres.DBTX) error {
	return pagesdb.New(executor).FindPage(ctx)
}`,
			want: []string{"single-statement"},
		},
		{
			name: "statement reached through a chain of receiver methods",
			source: `
func (r *Repository) Save(ctx context.Context, executor postgres.DBTX) error {
	if err := pagesdb.New(executor).TouchPage(ctx); err != nil {
		return err
	}
	return r.update(ctx, executor)
}
func (r *Repository) update(ctx context.Context, executor postgres.DBTX) error {
	return r.write(ctx, executor)
}
func (r *Repository) write(ctx context.Context, executor postgres.DBTX) error {
	return pagesdb.New(executor).UpdatePage(ctx)
}`,
			want: []string{"single-statement"},
		},
		{
			name: "receiver method that issues a statement called in a loop",
			source: `
func (r *Repository) CreateAll(ctx context.Context, executor postgres.DBTX, ids []string) error {
	for range ids {
		if err := r.Create(ctx, executor); err != nil {
			return err
		}
	}
	return nil
}
func (r *Repository) Create(ctx context.Context, executor postgres.DBTX) error {
	return pagesdb.New(executor).CreatePage(ctx)
}`,
			want: []string{"single-statement"},
		},
		{
			name: "statement then package function that issues a statement",
			source: `
func (r *Repository) Create(ctx context.Context, executor postgres.DBTX) error {
	if err := pagesdb.New(executor).CreatePage(ctx); err != nil {
		return err
	}
	return createContent(ctx, executor)
}
func createContent(ctx context.Context, executor postgres.DBTX) error {
	return pagesdb.New(executor).CreatePageContent(ctx)
}`,
			want: []string{"single-statement"},
		},
		{
			name: "receiver method that delegates its one statement",
			source: `
func (r *Repository) FindDefault(ctx context.Context, executor postgres.DBTX) error {
	return r.Find(ctx, executor)
}
func (r *Repository) Find(ctx context.Context, executor postgres.DBTX) error {
	return pagesdb.New(executor).FindPage(ctx)
}`,
		},
		{
			name: "statement and receiver helpers that issue no statement",
			source: `
func (r *Repository) Find(ctx context.Context) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}
	_, err = q.FindPage(ctx)
	return r.wrap(err)
}
func (r *Repository) wrap(err error) error { return r.unwrap(err) }
func (r *Repository) unwrap(err error) error { return r.wrap(err) }`,
		},
		{
			name: "ID allocation",
			source: `
func (r *Repository) Create(ctx context.Context, executor postgres.DBTX) error {
	id := guuid.New()
	contentID, err := guuid.NewV7()
	if err != nil {
		return err
	}
	return pagesdb.New(executor).CreatePage(ctx, id, contentID)
}`,
			want: []string{"id-allocation", "id-allocation"},
		},
		{
			name: "transaction control",
			source: `
func (r *Repository) Create(ctx context.Context) error {
	tx, err := r.db.Begin(ctx)
	if err != nil {
		return err
	}
	defer tx.Rollback(ctx)
	if err := postgres.RunInTransaction(ctx, r.db, nil); err != nil {
		return err
	}
	return tx.Commit(ctx)
}`,
			want: []string{"transaction-control", "transaction-control", "transaction-control", "transaction-control"},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			file, err := parser.ParseFile(token.NewFileSet(), "pages_repository.go", fixtureHeader+tc.source, parser.ParseComments)
			if err != nil {
				t.Fatalf("parse fixture: %v", err)
			}

			var got []string
			for _, f := range analyze(file) {
				got = append(got, f.rule)
			}

			if !slices.Equal(got, tc.want) {
				t.Errorf("rules = %q, want %q", got, tc.want)
			}
		})
	}
}

func TestAnalyzeAcrossPackageFiles(t *testing.T) {
	fset := token.NewFileSet()
	write, err := parser.ParseFile(fset, "pages_repository.go", fixtureHeader+`
func (r *Repository) FindForUpdate(ctx context.Context, executor postgres.DBTX) error {
	if err := pagesdb.New(executor).LockPage(ctx); err != nil {
		return err
	}
	return r.FindByID(ctx, executor)
}`, parser.ParseComments)
	if err != nil {
		t.Fatalf("parse write fixture: %v", err)
	}
	read, err := parser.ParseFile(fset, "pages_read_repository.go", `package pages

import (
	"context"

	pagesdb "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/pages"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

func (r *Repository) FindByID(ctx context.Context, executor postgres.DBTX) error {
	return pagesdb.New(executor).FindPage(ctx)
}`, parser.ParseComments)
	if err != nil {
		t.Fatalf("parse read fixture: %v", err)
	}

	findings := analyze(write, read)

	if len(findings) != 1 || findings[0].rule != "single-statement" {
		t.Fatalf("findings = %+v, want one single-statement finding", findings)
	}
	message := findings[0].message
	if !strings.Contains(message, "FindForUpdate") || !strings.Contains(message, "FindByID") {
		t.Errorf("message = %q, want it to name FindForUpdate and FindByID", message)
	}
}

func TestAnalyzeImports(t *testing.T) {
	const source = `package leaderboard

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
	ketoapi "github.com/ory/keto-client-go"
	"github.com/tadoku/tadoku/services/common/client/s2s"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/leaderboard"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/flipt"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	valkeyinfra "github.com/tadoku/tadoku/services/tadoku-api/infra/valkey"
	valkeygo "github.com/valkey-io/valkey-go"
)
`
	postgres := slices.Repeat([]string{"store-postgres-import"}, 3)
	provider := slices.Repeat([]string{"repository-provider-import"}, 5)
	cases := []struct {
		name string
		want []string
	}{
		{name: "leaderboard_cache.go", want: postgres},
		{name: "leaderboard_store.go", want: postgres},
		{name: "leaderboard_repository.go", want: provider},
		{name: "leaderboard_service.go", want: []string{"valkey-outside-store"}},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			file, err := parser.ParseFile(token.NewFileSet(), tc.name, source, parser.ImportsOnly)
			if err != nil {
				t.Fatalf("parse fixture: %v", err)
			}

			var got []string
			for _, f := range analyzeImports(tc.name, file) {
				got = append(got, f.rule)
			}

			if !slices.Equal(got, tc.want) {
				t.Errorf("rules = %q, want %q", got, tc.want)
			}
		})
	}
}
