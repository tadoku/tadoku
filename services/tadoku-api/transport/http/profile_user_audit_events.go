package http

import (
	"context"

	"github.com/oapi-codegen/nullable"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ProfileUserAuditEventsList(
	ctx context.Context,
	request openapi.ProfileUserAuditEventsListRequestObject,
) (openapi.ProfileUserAuditEventsListResponseObject, error) {
	category := openapi.All
	if request.Params.Category != nil {
		category = *request.Params.Category
	}
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 20, 100)
	if err != nil {
		return nil, err
	}

	parameters := api.AuditEventsParameters{UserID: request.Id, Category: api.AuditCategory(category), Page: page}
	if request.Params.IncludeLogCorrections != nil {
		parameters.IncludeLogCorrections = *request.Params.IncludeLogCorrections
	}

	result, err := s.application.ListUserAuditEvents(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "list user audit events", err)
		return nil, err
	}

	events := make([]openapi.ProfileAuditEvent, 0, len(result.Events))
	for _, event := range result.Events {
		entry := openapi.ProfileAuditEvent{
			Id:         event.ID,
			OccurredAt: event.OccurredAt,
			Action:     openapi.ProfileAuditEventAction(event.Action),
			Actor:      auditEventUser(event.Actor),
			Reason:     nullable.NewNullNullable[string](),
			Subject:    nullable.NewNullNullable[openapi.ProfileAuditEventSubject](),
			Rename:     nullable.NewNullNullable[openapi.ProfileAuditEventRename](),
		}
		if event.Rename != nil {
			entry.Rename.Set(openapi.ProfileAuditEventRename{From: event.Rename.From, To: event.Rename.To})
		}
		if event.Reason != nil {
			entry.Reason.Set(*event.Reason)
		}
		if event.Subject != nil {
			entry.Subject.Set(openapi.ProfileAuditEventSubject(auditEventUser(*event.Subject)))
		}
		events = append(events, entry)
	}

	return openapi.ProfileUserAuditEventsList200JSONResponse{
		Counts: openapi.ProfileAuditEventCounts{
			All:      result.Counts.All,
			Bans:     result.Counts.Bans,
			Deletion: result.Counts.Deletion,
		},
		Events:        events,
		TotalSize:     result.TotalSize,
		NextPageToken: result.NextPageToken,
	}, nil
}

func auditEventUser(user api.AuditEventUser) openapi.ProfileAuditEventUser {
	entry := openapi.ProfileAuditEventUser{Id: user.ID, DisplayName: nullable.NewNullNullable[string]()}
	if user.DisplayName != nil {
		entry.DisplayName.Set(*user.DisplayName)
	}
	return entry
}
