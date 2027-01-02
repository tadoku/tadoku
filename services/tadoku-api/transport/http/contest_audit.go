package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ModerationContestAudit(
	ctx context.Context,
	request openapi.ModerationContestAuditRequestObject,
) (openapi.ModerationContestAuditResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 20, 100)
	if err != nil {
		return nil, err
	}
	params := api.ContestAuditParameters{
		ContestID: request.ContestId,
		SubjectID: request.Params.UserId,
		Page:      page,
	}
	if request.Params.IncludeRegistrationUpdates != nil {
		params.IncludeRegistrationUpdates = *request.Params.IncludeRegistrationUpdates
	}
	if request.Params.IncludeLogCorrections != nil {
		params.IncludeLogCorrections = *request.Params.IncludeLogCorrections
	}
	result, err := s.application.ModerationContestAudit(ctx, params)
	if err != nil {
		s.logOperationError(ctx, "list contest audit events", err)
		return nil, err
	}

	events := make([]openapi.ModerationAuditEvent, 0, len(result.Events))
	for _, event := range result.Events {
		entry := openapi.ModerationAuditEvent{
			Id:         event.ID,
			OccurredAt: event.OccurredAt,
			Action:     openapi.ModerationAuditEventAction(event.Action),
			Actor:      auditEventUser(event.Actor),
			LogId:      event.LogID,
			Reason:     event.Reason,
		}
		if event.Subject != nil {
			entry.Subject = pointer(auditEventUser(*event.Subject))
		}
		if change := event.Registration; change != nil {
			entry.Registration = &openapi.ModerationRegistrationChange{
				PreviousLanguages: change.PreviousLanguages,
				LanguageCodes:     change.LanguageCodes,
				RemovedLogCount:   change.RemovedLogCount,
				RemovedScore:      change.RemovedScore,
			}
		}
		if change := event.Correction; change != nil {
			correction := &openapi.ModerationCorrectionChange{
				PreviousScore: change.PreviousScore,
				Score:         change.Score,
			}
			if change.ChangedFields != nil {
				fields := make([]openapi.ModerationCorrectionChangeChangedFields, len(change.ChangedFields))
				for i, field := range change.ChangedFields {
					fields[i] = openapi.ModerationCorrectionChangeChangedFields(field)
				}
				correction.ChangedFields = &fields
			}
			entry.Correction = correction
		}
		events = append(events, entry)
	}
	return openapi.ModerationContestAudit200JSONResponse{
		Body: openapi.ModerationAuditEvents{
			Events:        events,
			TotalSize:     result.TotalSize,
			NextPageToken: result.NextPageToken,
		},
		Headers: openapi.ModerationContestAudit200ResponseHeaders{CacheControl: pointer(privateNoStore)},
	}, nil
}
