package posts

import (
	"context"
	"math"
	"strconv"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

type Service struct {
	posts *PostsRepository
}

func NewService(posts *PostsRepository) *Service {
	return &Service{posts: posts}
}

// CreatePost requires the caller's transaction.
func (s *Service) CreatePost(ctx context.Context, parameters CreatePostParameters) (*Post, error) {
	if err := parameters.Validate(); err != nil {
		return nil, err
	}

	id := parameters.ID
	if id == nil {
		generated := uuidx.New(ctx)
		id = &generated
	}
	now := timex.Now(ctx)
	item := &Post{
		ID:          *id,
		Namespace:   parameters.Namespace,
		Slug:        parameters.Slug,
		Title:       parameters.Title,
		Content:     parameters.Content,
		PublishedAt: parameters.PublishedAt,
		CreatedAt:   &now,
		UpdatedAt:   &now,
	}

	contentID := uuidx.New(ctx)
	if err := s.posts.CreatePost(ctx, item, contentID); err != nil {
		return nil, err
	}
	if err := s.posts.CreatePostContent(
		ctx,
		item.ID,
		contentID,
		item.Title,
		item.Content,
		*item.CreatedAt,
	); err != nil {
		return nil, err
	}

	return s.posts.FindPostByID(ctx, item.Namespace, item.ID)
}

func (s *Service) DeletePost(ctx context.Context, namespace string, id uuid.UUID) error {
	return s.posts.DeletePost(ctx, namespace, id, timex.Now(ctx))
}

func (s *Service) FindPostBySlug(ctx context.Context, namespace, slug string) (*Post, error) {
	if namespace == "" {
		return nil, errx.NewInvalidInputError("namespace is required")
	}
	if slug == "" {
		return nil, errx.NewInvalidInputError("slug is required")
	}
	if !storableText(namespace) || !storableText(slug) {
		return nil, ErrPostNotFound
	}

	post, err := s.posts.FindPostBySlug(ctx, namespace, slug)
	if err != nil {
		return nil, err
	}
	if !post.IsPublished(timex.Now(ctx)) {
		return nil, ErrPostNotFound
	}

	return post, nil
}

func (s *Service) FindPostByID(ctx context.Context, namespace string, id uuid.UUID) (*Post, error) {
	if !storableText(namespace) {
		return nil, ErrPostNotFound
	}

	return s.posts.FindPostByID(ctx, namespace, id)
}

func (s *Service) ListPosts(ctx context.Context, namespace string, includeDrafts bool, pageSize, page int) (*PostList, error) {
	if namespace == "" {
		return nil, errx.NewInvalidInputError("namespace is required")
	}
	if pageSize < 0 {
		return nil, errx.NewInvalidInputError("page_size must not be negative")
	}
	if page < 0 {
		return nil, errx.NewInvalidInputError("page must not be negative")
	}
	if !storableText(namespace) {
		return &PostList{}, nil
	}
	if pageSize == 0 {
		pageSize = 10
	}
	if pageSize > 100 {
		pageSize = 100
	}

	offset := int64(page)
	if page > math.MaxInt64/pageSize {
		offset = math.MaxInt64
	} else {
		offset *= int64(pageSize)
	}

	posts, totalSize, err := s.posts.ListPosts(ctx, namespace, includeDrafts, timex.Now(ctx), int32(pageSize), offset)
	if err != nil {
		return nil, err
	}

	nextPageToken := ""
	if int64(pageSize) < int64(totalSize)-offset {
		nextPageToken = strconv.Itoa(page + 1)
	}

	return &PostList{
		Posts:         posts,
		TotalSize:     totalSize,
		NextPageToken: nextPageToken,
	}, nil
}

func (s *Service) ListNamespaces(ctx context.Context) ([]NamespaceCount, error) {
	return s.posts.ListNamespaces(ctx)
}

// UpdatePost requires the caller's transaction.
func (s *Service) UpdatePost(ctx context.Context, parameters UpdatePostParameters) (*Post, error) {
	if err := parameters.Validate(); err != nil {
		return nil, err
	}

	if err := s.posts.LockPost(ctx, parameters.Namespace, parameters.ID); err != nil {
		return nil, err
	}

	item, err := s.posts.FindPostByID(ctx, parameters.Namespace, parameters.ID)
	if err != nil {
		return nil, err
	}

	contentChanged := item.Title != parameters.Title || item.Content != parameters.Content
	item.Slug = parameters.Slug
	item.Title = parameters.Title
	item.Content = parameters.Content
	item.PublishedAt = parameters.PublishedAt
	now := timex.Now(ctx)
	item.UpdatedAt = &now

	if !contentChanged {
		if err := s.posts.UpdatePost(ctx, item, nil); err != nil {
			return nil, err
		}
		return s.posts.FindPostByID(ctx, item.Namespace, item.ID)
	}

	contentID := uuidx.New(ctx)
	if err := s.posts.UpdatePost(ctx, item, &contentID); err != nil {
		return nil, err
	}
	if err := s.posts.CreatePostContent(
		ctx,
		item.ID,
		contentID,
		item.Title,
		item.Content,
		*item.UpdatedAt,
	); err != nil {
		return nil, err
	}

	return s.posts.FindPostByID(ctx, item.Namespace, item.ID)
}

func (s *Service) GetPostVersion(
	ctx context.Context,
	namespace string,
	postID, contentID uuid.UUID,
) (*PostVersion, error) {
	content, position, err := s.posts.GetPostVersion(ctx, namespace, postID, contentID)
	if err != nil {
		return nil, err
	}

	return &PostVersion{PostContent: *content, Version: position}, nil
}

func (s *Service) ListPostVersions(ctx context.Context, namespace string, id uuid.UUID) ([]PostVersion, error) {
	contents, err := s.posts.ListPostVersions(ctx, namespace, id)
	if err != nil {
		return nil, err
	}

	versions := make([]PostVersion, 0, len(contents))
	for i, content := range contents {
		versions = append(versions, PostVersion{PostContent: content, Version: i + 1})
	}

	return versions, nil
}
