package pages

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/pages"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type PagesRepository struct {
	db *pgxpool.Pool
}

func NewPagesRepository(db *pgxpool.Pool) *PagesRepository {
	return &PagesRepository{db: db}
}

func (r *PagesRepository) CreatePage(ctx context.Context, item *Page, contentID uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	var publishedAt pgtype.Timestamp
	if item.PublishedAt != nil {
		publishedAt = postgres.Timestamp(*item.PublishedAt)
	}
	err = queries.New(executor).CreatePage(ctx, queries.CreatePageParams{
		ID:               postgres.UUID(item.ID),
		Namespace:        item.Namespace,
		Slug:             item.Slug,
		CurrentContentID: postgres.UUID(contentID),
		PublishedAt:      publishedAt,
		CreatedAt:        postgres.Timestamp(*item.CreatedAt),
		UpdatedAt:        postgres.Timestamp(*item.UpdatedAt),
	})
	if postgres.IsUniqueViolation(err) {
		return ErrPageAlreadyExists
	}
	if err != nil {
		return fmt.Errorf("create page: %w", err)
	}

	return nil
}

func (r *PagesRepository) CreatePageContent(ctx context.Context, pageID, contentID uuid.UUID, title, html string, createdAt time.Time) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	err = queries.New(executor).CreatePageContent(ctx, queries.CreatePageContentParams{
		ID:        postgres.UUID(contentID),
		PageID:    postgres.UUID(pageID),
		Title:     title,
		Html:      html,
		CreatedAt: postgres.Timestamp(createdAt),
	})
	if err != nil {
		return fmt.Errorf("create page content: %w", err)
	}

	return nil
}

func (r *PagesRepository) DeletePage(ctx context.Context, namespace string, id uuid.UUID, deletedAt time.Time) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	err = queries.New(executor).DeletePage(ctx, queries.DeletePageParams{
		Namespace: namespace,
		ID:        postgres.UUID(id),
		DeletedAt: postgres.Timestamp(deletedAt),
	})
	if err != nil {
		return fmt.Errorf("delete page: %w", err)
	}

	return nil
}

func (r *PagesRepository) FindPageBySlug(ctx context.Context, namespace, slug string) (*Page, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FindPageBySlug(ctx, queries.FindPageBySlugParams{
		Namespace: namespace,
		Slug:      slug,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrPageNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find page by slug: %w", err)
	}
	return pageFromFindRow(row), nil
}

func (r *PagesRepository) FindPageByID(ctx context.Context, namespace string, id uuid.UUID) (*Page, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FindPageByID(ctx, queries.FindPageByIDParams{
		Namespace: namespace,
		ID:        postgres.UUID(id),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrPageNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find page by ID: %w", err)
	}
	return pageFromFindRow(queries.FindPageBySlugRow(row)), nil
}

func pageFromFindRow(row queries.FindPageBySlugRow) *Page {
	var publishedAt *time.Time
	if row.PublishedAt.Valid {
		publishedAt = &row.PublishedAt.Time
	}
	return &Page{
		ID:          uuid.UUID(row.ID.Bytes),
		Namespace:   row.Namespace,
		Slug:        row.Slug,
		Title:       row.Title,
		HTML:        row.Html,
		PublishedAt: publishedAt,
		CreatedAt:   &row.CreatedAt.Time,
		UpdatedAt:   &row.UpdatedAt.Time,
	}
}

func (r *PagesRepository) ListPages(ctx context.Context, namespace string, includeDrafts bool, cutoff time.Time, limit int32, offset int64) ([]Page, int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, 0, err
	}

	rows, err := queries.New(executor).ListPages(ctx, queries.ListPagesParams{
		Namespace:     namespace,
		IncludeDrafts: includeDrafts,
		Cutoff:        postgres.Timestamp(cutoff),
		ResultLimit:   limit,
		StartFrom:     offset,
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list pages: %w", err)
	}

	result := make([]Page, 0, len(rows))
	var total int
	for _, row := range rows {
		total = int(row.TotalSize)
		if !row.ID.Valid {
			continue
		}

		var publishedAt *time.Time
		if row.PublishedAt.Valid {
			publishedAt = &row.PublishedAt.Time
		}
		result = append(result, Page{
			ID:          uuid.UUID(row.ID.Bytes),
			Namespace:   row.Namespace.String,
			Slug:        row.Slug.String,
			Title:       row.Title.String,
			HTML:        row.Html.String,
			PublishedAt: publishedAt,
			CreatedAt:   &row.CreatedAt.Time,
			UpdatedAt:   &row.UpdatedAt.Time,
		})
	}

	return result, total, nil
}

func (r *PagesRepository) ListNamespaces(ctx context.Context) ([]NamespaceCount, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListPageNamespaces(ctx)
	if err != nil {
		return nil, fmt.Errorf("list page namespaces: %w", err)
	}

	namespaces := make([]NamespaceCount, 0, len(rows))
	for _, row := range rows {
		namespaces = append(namespaces, NamespaceCount{Namespace: row.Namespace, Count: int(row.DocumentCount)})
	}

	return namespaces, nil
}

// LockPage holds a row lock until the caller's transaction ends, so call it inside one before reading the
// page it changes.
func (r *PagesRepository) LockPage(ctx postgres.TxContext, namespace string, id uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	_, err = queries.New(executor).LockPage(ctx, queries.LockPageParams{
		ID:        postgres.UUID(id),
		Namespace: namespace,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrPageNotFound
	}
	if err != nil {
		return fmt.Errorf("lock page: %w", err)
	}

	return nil
}

func (r *PagesRepository) UpdatePage(ctx postgres.TxContext, item *Page, contentID *uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	var publishedAt pgtype.Timestamp
	if item.PublishedAt != nil {
		publishedAt = postgres.Timestamp(*item.PublishedAt)
	}
	_, err = queries.New(executor).UpdatePage(ctx, queries.UpdatePageParams{
		ID:               postgres.UUID(item.ID),
		Namespace:        item.Namespace,
		Slug:             item.Slug,
		CurrentContentID: postgres.NullableUUID(contentID),
		PublishedAt:      publishedAt,
		UpdatedAt:        postgres.Timestamp(*item.UpdatedAt),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrPageNotFound
	}
	if postgres.IsUniqueViolation(err) {
		return ErrPageAlreadyExists
	}
	if err != nil {
		return fmt.Errorf("update page: %w", err)
	}

	return nil
}

// GetPageVersion returns the content and its 1-based position in ListPageVersions order. The SQL count must use the
// list's order.
func (r *PagesRepository) GetPageVersion(
	ctx context.Context,
	namespace string,
	pageID, contentID uuid.UUID,
) (*PageContent, int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, 0, err
	}

	row, err := queries.New(executor).GetPageVersion(ctx, queries.GetPageVersionParams{
		ContentID: postgres.UUID(contentID),
		PageID:    postgres.UUID(pageID),
		Namespace: namespace,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, 0, ErrPageNotFound
	}
	if err != nil {
		return nil, 0, fmt.Errorf("get page version: %w", err)
	}

	content := &PageContent{
		ID:        uuid.UUID(row.ID.Bytes),
		Title:     row.Title,
		HTML:      row.Html,
		CreatedAt: row.CreatedAt.Time,
	}

	return content, int(row.Position), nil
}

// ListPageVersions returns the page's contents in version order, oldest first.
func (r *PagesRepository) ListPageVersions(ctx context.Context, namespace string, id uuid.UUID) ([]PageContent, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListPageVersions(ctx, queries.ListPageVersionsParams{
		Namespace: namespace,
		PageID:    postgres.UUID(id),
	})
	if err != nil {
		return nil, fmt.Errorf("list page versions: %w", err)
	}

	contents := make([]PageContent, 0, len(rows))
	for _, row := range rows {
		contents = append(contents, PageContent{
			ID:        uuid.UUID(row.ID.Bytes),
			Title:     row.Title,
			CreatedAt: row.CreatedAt.Time,
		})
	}

	return contents, nil
}
