package posts

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/posts"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type PostsRepository struct {
	db *pgxpool.Pool
}

func NewPostsRepository(db *pgxpool.Pool) *PostsRepository {
	return &PostsRepository{
		db: db,
	}
}

func (r *PostsRepository) CreatePost(ctx context.Context, item *Post, contentID uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	var publishedAt pgtype.Timestamp
	if item.PublishedAt != nil {
		publishedAt = postgres.Timestamp(*item.PublishedAt)
	}
	err = queries.New(executor).CreatePost(ctx, queries.CreatePostParams{
		ID:               postgres.UUID(item.ID),
		Namespace:        item.Namespace,
		Slug:             item.Slug,
		CurrentContentID: postgres.UUID(contentID),
		PublishedAt:      publishedAt,
		CreatedAt:        postgres.Timestamp(*item.CreatedAt),
		UpdatedAt:        postgres.Timestamp(*item.UpdatedAt),
	})
	if postgres.IsUniqueViolation(err) {
		return ErrPostAlreadyExists
	}
	if err != nil {
		return fmt.Errorf("create post: %w", err)
	}

	return nil
}

func (r *PostsRepository) CreatePostContent(ctx context.Context, postID, contentID uuid.UUID, title, content string, createdAt time.Time) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	err = queries.New(executor).CreatePostContent(ctx, queries.CreatePostContentParams{
		ID:        postgres.UUID(contentID),
		PostID:    postgres.UUID(postID),
		Title:     title,
		Content:   content,
		CreatedAt: postgres.Timestamp(createdAt),
	})
	if err != nil {
		return fmt.Errorf("create post content: %w", err)
	}

	return nil
}

func (r *PostsRepository) DeletePost(ctx context.Context, namespace string, id uuid.UUID, deletedAt time.Time) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	err = queries.New(executor).DeletePost(ctx, queries.DeletePostParams{
		Namespace: namespace,
		ID:        postgres.UUID(id),
		DeletedAt: postgres.Timestamp(deletedAt),
	})
	if err != nil {
		return fmt.Errorf("delete post: %w", err)
	}

	return nil
}

func (r *PostsRepository) FindPostBySlug(ctx context.Context, namespace, slug string) (*Post, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FindPostBySlug(ctx, queries.FindPostBySlugParams{
		Namespace: namespace,
		Slug:      slug,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrPostNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find post by slug: %w", err)
	}
	return postFromFindRow(row), nil
}

func (r *PostsRepository) FindPostByID(ctx context.Context, namespace string, id uuid.UUID) (*Post, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FindPostByID(ctx, queries.FindPostByIDParams{
		Namespace: namespace,
		ID:        postgres.UUID(id),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrPostNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find post by ID: %w", err)
	}
	return postFromFindRow(queries.FindPostBySlugRow(row)), nil
}

func postFromFindRow(row queries.FindPostBySlugRow) *Post {
	var publishedAt *time.Time
	if row.PublishedAt.Valid {
		publishedAt = &row.PublishedAt.Time
	}
	return &Post{
		ID:          uuid.UUID(row.ID.Bytes),
		Namespace:   row.Namespace,
		Slug:        row.Slug,
		Title:       row.Title,
		Content:     row.Content,
		PublishedAt: publishedAt,
		CreatedAt:   &row.CreatedAt.Time,
		UpdatedAt:   &row.UpdatedAt.Time,
	}
}

func (r *PostsRepository) ListPosts(ctx context.Context, namespace string, includeDrafts bool, cutoff time.Time, limit int32, offset int64) ([]Post, int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, 0, err
	}

	rows, err := queries.New(executor).ListPosts(ctx, queries.ListPostsParams{
		Namespace:     namespace,
		IncludeDrafts: includeDrafts,
		Cutoff:        postgres.Timestamp(cutoff),
		ResultLimit:   limit,
		StartFrom:     offset,
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list posts: %w", err)
	}

	result := make([]Post, 0, len(rows))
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

		result = append(result, Post{
			ID:          uuid.UUID(row.ID.Bytes),
			Namespace:   row.Namespace.String,
			Slug:        row.Slug.String,
			Title:       row.Title.String,
			Content:     row.Content.String,
			PublishedAt: publishedAt,
			CreatedAt:   &row.CreatedAt.Time,
			UpdatedAt:   &row.UpdatedAt.Time,
		})
	}

	return result, total, nil
}

func (r *PostsRepository) ListNamespaces(ctx context.Context) ([]NamespaceCount, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListPostNamespaces(ctx)
	if err != nil {
		return nil, fmt.Errorf("list post namespaces: %w", err)
	}

	namespaces := make([]NamespaceCount, 0, len(rows))
	for _, row := range rows {
		namespaces = append(namespaces, NamespaceCount{Namespace: row.Namespace, Count: int(row.DocumentCount)})
	}

	return namespaces, nil
}

// LockPost holds a row lock until the caller's transaction ends, so call it inside one before reading the
// post it changes.
func (r *PostsRepository) LockPost(ctx postgres.TxContext, namespace string, id uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	_, err = queries.New(executor).LockPost(ctx, queries.LockPostParams{
		ID:        postgres.UUID(id),
		Namespace: namespace,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrPostNotFound
	}
	if err != nil {
		return fmt.Errorf("lock post: %w", err)
	}

	return nil
}

func (r *PostsRepository) UpdatePost(ctx postgres.TxContext, item *Post, contentID *uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	var publishedAt pgtype.Timestamp
	if item.PublishedAt != nil {
		publishedAt = postgres.Timestamp(*item.PublishedAt)
	}
	_, err = queries.New(executor).UpdatePost(ctx, queries.UpdatePostParams{
		ID:               postgres.UUID(item.ID),
		Namespace:        item.Namespace,
		Slug:             item.Slug,
		CurrentContentID: postgres.NullableUUID(contentID),
		PublishedAt:      publishedAt,
		UpdatedAt:        postgres.Timestamp(*item.UpdatedAt),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return ErrPostNotFound
	}
	if postgres.IsUniqueViolation(err) {
		return ErrPostAlreadyExists
	}
	if err != nil {
		return fmt.Errorf("update post: %w", err)
	}

	return nil
}

// GetPostVersion returns the content and its 1-based position in ListPostVersions order. The SQL count must use the
// list's order.
func (r *PostsRepository) GetPostVersion(
	ctx context.Context,
	namespace string,
	postID, contentID uuid.UUID,
) (*PostContent, int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, 0, err
	}

	row, err := queries.New(executor).GetPostVersion(ctx, queries.GetPostVersionParams{
		ContentID: postgres.UUID(contentID),
		PostID:    postgres.UUID(postID),
		Namespace: namespace,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, 0, ErrPostNotFound
	}
	if err != nil {
		return nil, 0, fmt.Errorf("get post version: %w", err)
	}

	content := &PostContent{
		ID:        uuid.UUID(row.ID.Bytes),
		Title:     row.Title,
		Content:   row.Content,
		CreatedAt: row.CreatedAt.Time,
	}

	return content, int(row.Position), nil
}

// ListPostVersions returns the post's contents in version order, oldest first.
func (r *PostsRepository) ListPostVersions(ctx context.Context, namespace string, id uuid.UUID) ([]PostContent, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListPostVersions(ctx, queries.ListPostVersionsParams{
		Namespace: namespace,
		PostID:    postgres.UUID(id),
	})
	if err != nil {
		return nil, fmt.Errorf("list post versions: %w", err)
	}

	contents := make([]PostContent, 0, len(rows))
	for _, row := range rows {
		contents = append(contents, PostContent{
			ID:        uuid.UUID(row.ID.Bytes),
			Title:     row.Title,
			CreatedAt: row.CreatedAt.Time,
		})
	}

	return contents, nil
}
