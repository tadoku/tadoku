package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

type Log = logs.Log
type LogList = logs.LogList
type UserLogsParameters = logs.UserLogsParameters
type ContestLogsParameters = logs.ContestLogsParameters
type LogFilters = logs.Filters
type ExportedLog = logs.ExportedLog

func (a *Application) FindLog(ctx context.Context, id uuid.UUID) (*Log, error) {
	return a.logs.FindLogForViewer(ctx, id, a.logViewer(ctx))
}

func (a *Application) ListUserLogs(ctx context.Context, parameters UserLogsParameters) (*LogList, error) {
	viewer := a.logViewer(ctx)
	if _, isAdmin := viewer.(logs.AdminViewer); parameters.IncludeDeleted && !isAdmin {
		return nil, errx.NewForbiddenError("include_deleted requires administrator access")
	}

	return a.logs.ListUserLogs(ctx, parameters, viewer)
}

func (a *Application) logViewer(ctx context.Context) logs.Viewer {
	actorID, hasActor := identity.ActorID(ctx)
	switch {
	case hasActor && identity.FromContext(ctx).Token != nil:
		return logs.OwnerViewer{UserID: actorID}
	case hasActor && a.roles.IsAdminOrFalse(ctx):
		return logs.AdminViewer{}
	case hasActor:
		return logs.UserViewer{UserID: actorID}
	default:
		return logs.GuestViewer{}
	}
}

func (a *Application) ListContestLogs(ctx context.Context, parameters ContestLogsParameters) (*LogList, error) {
	if parameters.IncludeDeleted && !a.roles.IsAdminOrFalse(ctx) {
		return nil, errx.NewForbiddenError("include_deleted requires administrator access")
	}

	if err := a.contests.RequireExistingContest(ctx, parameters.ContestID); err != nil {
		return nil, err
	}
	return a.logs.ListContestLogs(ctx, parameters)
}

func (a *Application) ExportOwnLogs(ctx context.Context) ([]ExportedLog, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}

	actorID, err := identity.RequireActorID(ctx)
	if err != nil {
		return nil, err
	}

	return a.logs.ExportUserLogs(ctx, actorID)
}
