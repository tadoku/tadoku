package pages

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
	pages *PagesRepository
}

func NewService(pages *PagesRepository) *Service {
	return &Service{pages: pages}
}

// CreatePage requires the caller's transaction.
func (s *Service) CreatePage(ctx context.Context, parameters CreatePageParameters) (*Page, error) {
	if err := parameters.Validate(); err != nil {
		return nil, err
	}

	id := parameters.ID
	if id == nil {
		generated := uuidx.New(ctx)
		id = &generated
	}
	now := timex.Now(ctx)
	item := &Page{
		ID:          *id,
		Namespace:   parameters.Namespace,
		Slug:        parameters.Slug,
		Title:       parameters.Title,
		HTML:        parameters.HTML,
		PublishedAt: parameters.PublishedAt,
		CreatedAt:   &now,
		UpdatedAt:   &now,
	}

	contentID := uuidx.New(ctx)
	if err := s.pages.CreatePage(ctx, item, contentID); err != nil {
		return nil, err
	}
	if err := s.pages.CreatePageContent(ctx, item.ID, contentID, item.Title, item.HTML, *item.CreatedAt); err != nil {
		return nil, err
	}

	return s.pages.FindPageByID(ctx, item.Namespace, item.ID)
}

func (s *Service) DeletePage(ctx context.Context, namespace string, id uuid.UUID) error {
	return s.pages.DeletePage(ctx, namespace, id, timex.Now(ctx))
}

func (s *Service) FindPageBySlug(ctx context.Context, namespace, slug string) (*Page, error) {
	if namespace == "" {
		return nil, errx.NewInvalidInputError("namespace is required")
	}
	if slug == "" {
		return nil, errx.NewInvalidInputError("slug is required")
	}
	if !storableText(namespace) || !storableText(slug) {
		return nil, ErrPageNotFound
	}

	page, err := s.pages.FindPageBySlug(ctx, namespace, slug)
	if err != nil {
		return nil, err
	}
	if !page.IsPublished(timex.Now(ctx)) {
		return nil, ErrPageNotFound
	}

	return page, nil
}

func (s *Service) FindPageByID(ctx context.Context, namespace string, id uuid.UUID) (*Page, error) {
	if !storableText(namespace) {
		return nil, ErrPageNotFound
	}

	return s.pages.FindPageByID(ctx, namespace, id)
}

func (s *Service) ListPages(ctx context.Context, namespace string, includeDrafts bool, pageSize, page int) (*PageList, error) {
	if namespace == "" {
		return nil, errx.NewInvalidInputError("namespace is required")
	}
	if pageSize < 0 {
		return nil, errx.NewInvalidInputError("page_size must not be negative")
	}
	if page < 0 {
		return nil, errx.NewInvalidInputError("page must not be negative")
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

	pages, totalSize, err := s.pages.ListPages(ctx, namespace, includeDrafts, timex.Now(ctx), int32(pageSize), offset)
	if err != nil {
		return nil, err
	}

	nextPageToken := ""
	if int64(pageSize) < int64(totalSize)-offset {
		nextPageToken = strconv.Itoa(page + 1)
	}

	return &PageList{Pages: pages, TotalSize: totalSize, NextPageToken: nextPageToken}, nil
}

func (s *Service) ListNamespaces(ctx context.Context) ([]NamespaceCount, error) {
	return s.pages.ListNamespaces(ctx)
}

// UpdatePage requires the caller's transaction.
func (s *Service) UpdatePage(ctx context.Context, parameters UpdatePageParameters) (*Page, error) {
	if err := parameters.Validate(); err != nil {
		return nil, err
	}

	if err := s.pages.LockPage(ctx, parameters.Namespace, parameters.ID); err != nil {
		return nil, err
	}

	item, err := s.pages.FindPageByID(ctx, parameters.Namespace, parameters.ID)
	if err != nil {
		return nil, err
	}

	contentChanged := item.Title != parameters.Title || item.HTML != parameters.HTML
	item.Slug = parameters.Slug
	item.Title = parameters.Title
	item.HTML = parameters.HTML
	item.PublishedAt = parameters.PublishedAt
	now := timex.Now(ctx)
	item.UpdatedAt = &now

	if !contentChanged {
		if err := s.pages.UpdatePage(ctx, item, nil); err != nil {
			return nil, err
		}
		return s.pages.FindPageByID(ctx, item.Namespace, item.ID)
	}

	contentID := uuidx.New(ctx)
	if err := s.pages.UpdatePage(ctx, item, &contentID); err != nil {
		return nil, err
	}
	if err := s.pages.CreatePageContent(ctx, item.ID, contentID, item.Title, item.HTML, *item.UpdatedAt); err != nil {
		return nil, err
	}

	return s.pages.FindPageByID(ctx, item.Namespace, item.ID)
}

func (s *Service) GetPageVersion(
	ctx context.Context,
	namespace string,
	pageID, contentID uuid.UUID,
) (*PageVersion, error) {
	content, position, err := s.pages.GetPageVersion(ctx, namespace, pageID, contentID)
	if err != nil {
		return nil, err
	}

	return &PageVersion{PageContent: *content, Version: position}, nil
}

func (s *Service) ListPageVersions(ctx context.Context, namespace string, id uuid.UUID) ([]PageVersion, error) {
	contents, err := s.pages.ListPageVersions(ctx, namespace, id)
	if err != nil {
		return nil, err
	}

	versions := make([]PageVersion, 0, len(contents))
	for i, content := range contents {
		versions = append(versions, PageVersion{PageContent: content, Version: i + 1})
	}

	return versions, nil
}
