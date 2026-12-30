package api

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/pages"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

type Page = pages.Page

func (a *Application) FindPageBySlug(ctx context.Context, namespace, slug string) (*pages.Page, error) {
	page, err := a.pages.FindPageBySlug(ctx, namespace, slug)
	if err == nil {
		page.PublishedAt = nil
		page.CreatedAt = nil
		page.UpdatedAt = nil
		return page, nil
	}
	if !errors.Is(err, pages.ErrPageNotFound) {
		return nil, err
	}

	id, err := uuid.Parse(slug)
	if err != nil {
		return nil, pages.ErrPageNotFound
	}
	return a.FindPageByID(ctx, namespace, id)
}

func (a *Application) FindPageByID(ctx context.Context, namespace string, id uuid.UUID) (*pages.Page, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	return a.pages.FindPageByID(ctx, namespace, id)
}

func (a *Application) ListPages(
	ctx context.Context,
	namespace string,
	includeDrafts bool,
	page paging.Page,
) (*pages.PageList, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	return a.pages.ListPages(ctx, namespace, includeDrafts, page)
}

func (a *Application) ListPageNamespaces(ctx context.Context) ([]pages.NamespaceCount, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	return a.pages.ListNamespaces(ctx)
}

type CreatePageParameters = pages.CreatePageParameters

func (a *Application) CreatePage(ctx context.Context, parameters CreatePageParameters) (*pages.Page, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	var result *pages.Page
	err := postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) (err error) {
		result, err = a.pages.CreatePage(ctx, parameters)
		return err
	})
	if err != nil {
		return nil, err
	}

	return result, nil
}

type UpdatePageParameters = pages.UpdatePageParameters

func (a *Application) UpdatePage(ctx context.Context, parameters UpdatePageParameters) (*pages.Page, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	var result *pages.Page
	err := postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) (err error) {
		result, err = a.pages.UpdatePage(ctx, parameters)
		return err
	})
	if err != nil {
		return nil, err
	}

	return result, nil
}

func (a *Application) DeletePage(ctx context.Context, namespace string, id uuid.UUID) error {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return err
	}

	return a.pages.DeletePage(ctx, namespace, id)
}

func (a *Application) ListPageVersions(ctx context.Context, namespace string, id uuid.UUID) ([]pages.PageVersion, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	return a.pages.ListPageVersions(ctx, namespace, id)
}

func (a *Application) GetPageVersion(ctx context.Context, namespace string, pageID, contentID uuid.UUID) (*pages.PageVersion, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	return a.pages.GetPageVersion(ctx, namespace, pageID, contentID)
}
