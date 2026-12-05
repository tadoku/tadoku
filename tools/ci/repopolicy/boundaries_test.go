package main

import (
	"go/parser"
	"go/token"
	"slices"
	"testing"
)

const pagesCache = `package pages

type PageCache struct{}

func NewPageCache() *PageCache { return &PageCache{} }
`

func TestAnalyzeBoundaries(t *testing.T) {
	cases := []struct {
		name  string
		files map[string]string
		want  []string
	}{
		{
			name: "cache reads authorization facts",
			files: map[string]string{"profile_cache.go": `package profile

import (
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
)
`},
			want: []string{"store-authorization-import", "store-authorization-import", "store-authorization-import"},
		},
		{
			name: "store keeps its own provider",
			files: map[string]string{"leaderboard_store.go": `package leaderboard

import valkey "github.com/tadoku/tadoku/services/tadoku-api/infra/valkey"
`},
		},
		{
			name: "repository queries the pool directly",
			files: map[string]string{"pages_repository.go": fixtureHeader + `
func (r *Repository) Count(ctx context.Context) error {
	_, err := r.db.Exec(ctx, "select 1")
	pool := r.db
	pagesdb.New(pool)
	return err
}`},
			want: []string{"repository-pool", "repository-pool"},
		},
		{
			name: "pool field declared in another repository file",
			files: map[string]string{
				"pages_repository.go": fixtureHeader,
				"pages_read_repository.go": `package pages

import "context"

func (r *Repository) Count(ctx context.Context) { r.db.QueryRow(ctx, "select 1") }
`,
			},
			want: []string{"repository-pool"},
		},
		{
			name: "repository keeps queries or a pool past one operation",
			files: map[string]string{"pages_repository.go": fixtureHeader + `
type cached struct {
	q  *pagesdb.Queries
	tx pagesdb.DBTX
}

func count(ctx context.Context, pool *pgxpool.Pool) {}

func (r *Repository) countWith(ctx context.Context, pool *pgxpool.Pool) {}
`},
			want: slices.Repeat([]string{"repository-pool"}, 4),
		},
		{
			name: "repository holds a pool another way",
			files: map[string]string{
				"domain.go": `package pages

import (
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type PageRepository struct{ pool *pgxpool.Pool }

type embedded struct{ *pgxpool.Pool }

type handles struct {
	db   postgres.DBTX
	tx   pgx.Tx
	conn *pgxpool.Conn
}
`,
				"pages_repository.go": `package pages

import "context"

func (r *PageRepository) Count(ctx context.Context) { r.pool.QueryRow(ctx, "select 1") }
`,
			},
			want: slices.Repeat([]string{"repository-pool"}, 5),
		},
		{
			name: "repository method in another file takes the pool",
			files: map[string]string{
				"pages_repository.go": fixtureHeader,
				"read.go": `package pages

import (
	"context"

	"github.com/jackc/pgx/v5/pgxpool"
)

func (r *Repository) Count(ctx context.Context, pool *pgxpool.Pool) { pool.QueryRow(ctx, "select 1") }
`,
			},
			want: []string{"repository-pool"},
		},
		{
			name: "constructor stores the pool",
			files: map[string]string{"pages_repository.go": fixtureHeader + `
func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }
`},
		},
		{
			name: "repository goes through the executor",
			files: map[string]string{"pages_repository.go": fixtureHeader + `
func (r *Repository) Count(ctx context.Context) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	_, err = executor.Exec(ctx, "select 1")
	return err
}`},
		},
		{
			name: "repository and cache call each other",
			files: map[string]string{
				"pages_repository.go": fixtureHeader + `
type cachedRepository struct{ cache *PageCache }

func newCached() *PageCache { return NewPageCache() }
`,
				"pages_cache.go": pagesCache + `
func (c *PageCache) Rebuild(r *Repository) {}
`,
			},
			want: slices.Repeat([]string{"repository-store-call"}, 4),
		},
		{
			name: "service composes repository and cache",
			files: map[string]string{
				"pages_repository.go": fixtureHeader,
				"pages_cache.go":      pagesCache,
				"pages_service.go": `package pages

type Service struct {
	repository *Repository
	cache      *PageCache
}
`,
			},
		},
		{
			name: "exported repository signature leaks generated rows",
			files: map[string]string{"pages_repository.go": fixtureHeader + `
func (r *Repository) List(ctx context.Context, params pagesdb.ListParams) ([]pagesdb.Page, error) {
	return nil, nil
}

func MapPage(row *pagesdb.Page) string { return "" }
`},
			want: []string{"repository-signature", "repository-signature"},
		},
		{
			name: "repository methods and exported types hide generated and wire types",
			files: map[string]string{"pages_repository.go": fixtureHeader + `
type Page = pagesdb.Page

func (r *Repository) list(ctx context.Context) ([]pagesdb.Page, error) { return nil, nil }

func Published(at pg.Timestamptz) bool { return at.Valid }

func (r *Repository) Queries() *pagesdb.Queries { return nil }
`},
			want: slices.Repeat([]string{"repository-signature"}, 4),
		},
		{
			name: "repository method in a sibling file leaks generated rows",
			files: map[string]string{
				"pages_repository.go": fixtureHeader,
				"page_reads.go": `package pages

import (
	"context"

	pagesdb "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/pages"
)

func (r *Repository) ListRows(ctx context.Context) ([]pagesdb.Page, error) { return nil, nil }

func pageFromRow(row pagesdb.Page) string { return "" }

type pageView struct{}

func (v pageView) Row() pagesdb.Page { return pagesdb.Page{} }
`,
			},
			want: []string{"repository-signature"},
		},
		{
			name: "unexported mapping may name generated rows",
			files: map[string]string{"pages_repository.go": fixtureHeader + `
func pageFromRow(row pagesdb.Page, at pg.Timestamptz) string { return "" }
`},
		},
	}

	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			fset := token.NewFileSet()
			var files []sourceFile
			for name, source := range tc.files {
				file, err := parser.ParseFile(fset, name, source, parser.ParseComments)
				if err != nil {
					t.Fatalf("parse fixture: %v", err)
				}
				files = append(files, sourceFile{name: name, file: file})
			}

			var got []string
			for _, f := range analyzeBoundaries(files...) {
				got = append(got, f.rule)
			}
			slices.Sort(got)

			if !slices.Equal(got, tc.want) {
				t.Errorf("rules = %q, want %q", got, tc.want)
			}
		})
	}
}
