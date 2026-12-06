package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/announcements"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

type Announcement = announcements.Announcement

func (a *Application) FindAnnouncementByID(ctx context.Context, namespace string, id uuid.UUID) (*announcements.Announcement, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	return a.announcements.FindAnnouncementByID(ctx, namespace, id)
}

func (a *Application) ListActiveAnnouncements(ctx context.Context, namespace string) ([]announcements.Announcement, error) {
	return a.announcements.ListActiveAnnouncements(ctx, namespace)
}

func (a *Application) ListAnnouncements(
	ctx context.Context,
	namespace string,
	page paging.Page,
) (*announcements.AnnouncementList, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	return a.announcements.ListAnnouncements(ctx, namespace, page)
}

type CreateAnnouncementParameters = announcements.CreateAnnouncementParameters

func (a *Application) CreateAnnouncement(ctx context.Context, parameters CreateAnnouncementParameters) (*announcements.Announcement, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	var result *announcements.Announcement
	err := postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) (err error) {
		result, err = a.announcements.CreateAnnouncement(ctx, parameters)
		return err
	})
	if err != nil {
		return nil, err
	}

	return result, nil
}

type UpdateAnnouncementParameters = announcements.UpdateAnnouncementParameters

func (a *Application) UpdateAnnouncement(ctx context.Context, parameters UpdateAnnouncementParameters) (*announcements.Announcement, error) {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return nil, err
	}

	var result *announcements.Announcement
	err := postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) (err error) {
		result, err = a.announcements.UpdateAnnouncement(ctx, parameters)
		return err
	})
	if err != nil {
		return nil, err
	}

	return result, nil
}

func (a *Application) DeleteAnnouncement(ctx context.Context, namespace string, id uuid.UUID) error {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return err
	}

	return a.announcements.DeleteAnnouncement(ctx, namespace, id)
}
