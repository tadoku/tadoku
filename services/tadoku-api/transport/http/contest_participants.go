package http

import (
	"context"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ModerationParticipantList(
	ctx context.Context,
	request openapi.ModerationParticipantListRequestObject,
) (openapi.ModerationParticipantListResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 20, 100)
	if err != nil {
		return nil, err
	}
	params := api.ParticipantListParameters{ContestID: request.ContestId, Page: page}
	if request.Params.Query != nil {
		params.Query = *request.Params.Query
	}
	if request.Params.UserId != nil {
		userID := uuid.UUID(*request.Params.UserId)
		params.UserID = &userID
	}

	result, err := s.application.ModerationParticipantList(ctx, params)
	if err != nil {
		s.logOperationError(ctx, "list contest participants for moderation", err)
		return nil, err
	}

	participants := make([]openapi.ModerationParticipant, 0, len(result.Participants))
	for _, item := range result.Participants {
		participants = append(participants, openapi.ModerationParticipant{
			UserId:        item.UserID,
			DisplayName:   item.DisplayName,
			LanguageCodes: item.LanguageCodes,
			Rank:          item.Rank,
			Score:         item.Score,
			LogCount:      item.LogCount,
		})
	}
	return openapi.ModerationParticipantList200JSONResponse{
		Body: openapi.ModerationParticipants{
			RegistrationChangesOpen: &result.RegistrationChangesOpen,
			Participants:            participants,
			TotalSize:               result.TotalSize,
			NextPageToken:           result.NextPageToken,
		},
		Headers: openapi.ModerationParticipantList200ResponseHeaders{CacheControl: pointer(privateNoStore)},
	}, nil
}

func (s *server) ModerationRegistrationPreview(
	ctx context.Context,
	request openapi.ModerationRegistrationPreviewRequestObject,
) (openapi.ModerationRegistrationPreviewResponseObject, error) {
	params := api.ContestRegistrationUpsertParameters{
		ContestID:     request.ContestId,
		LanguageCodes: request.Params.Language,
	}
	impact, err := s.application.ModerationRegistrationPreview(ctx, request.UserId, params)
	if err != nil {
		s.logOperationError(ctx, "preview contest registration change", err)
		return nil, err
	}
	var response openapi.ModerationRegistrationPreview200JSONResponse
	response.Body.RemovedLogCount = impact.RemovedLogCount
	response.Body.RemovedScore = impact.RemovedScore
	response.Body.Revision = impact.Revision
	response.Headers.CacheControl = pointer(privateNoStore)
	return response, nil
}

func (s *server) ModerationRegistrationUpdate(
	ctx context.Context,
	request openapi.ModerationRegistrationUpdateRequestObject,
) (openapi.ModerationRegistrationUpdateResponseObject, error) {
	if len(request.Body.Revision) != 64 {
		return nil, errx.NewInvalidInputError("revision must be 64 characters")
	}
	params := api.ContestRegistrationUpsertParameters{
		ContestID:     request.ContestId,
		LanguageCodes: request.Body.LanguageCodes,
	}
	err := s.application.ModerationRegistrationUpdate(ctx, request.UserId, params, request.Body.Revision)
	if err != nil {
		s.logOperationError(ctx, "update contest registration", err)
		return nil, err
	}
	return openapi.ModerationRegistrationUpdate204Response{}, nil
}

func (s *server) ModerationParticipantLogs(
	ctx context.Context,
	request openapi.ModerationParticipantLogsRequestObject,
) (openapi.ModerationParticipantLogsResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 50, 100)
	if err != nil {
		return nil, err
	}
	result, err := s.application.ModerationParticipantLogs(ctx, request.ContestId, request.UserId, page)
	if err != nil {
		s.logOperationError(ctx, "list participant logs for moderation", err)
		return nil, err
	}
	return openapi.ModerationParticipantLogs200JSONResponse{
		Body:    logListResponse(result),
		Headers: openapi.ModerationParticipantLogs200ResponseHeaders{CacheControl: pointer(privateNoStore)},
	}, nil
}

func (s *server) ModerationOriginalLog(
	ctx context.Context,
	request openapi.ModerationOriginalLogRequestObject,
) (openapi.ModerationOriginalLogResponseObject, error) {
	log, err := s.application.ModerationOriginalLog(ctx, request.ContestId, request.UserId, request.LogId)
	if err != nil {
		s.logOperationError(ctx, "read original log for moderation", err)
		return nil, err
	}
	return openapi.ModerationOriginalLog200JSONResponse{
		Body:    logResponse(*log),
		Headers: openapi.ModerationOriginalLog200ResponseHeaders{CacheControl: pointer(privateNoStore)},
	}, nil
}

func (s *server) ModerationScorePreview(
	ctx context.Context,
	request openapi.ModerationScorePreviewRequestObject,
) (openapi.ModerationScorePreviewResponseObject, error) {
	body := request.Body
	tags, err := moderationTags(body.Tags)
	if err != nil {
		return nil, err
	}
	params := api.ModerationScoreParameters{
		UnitKey:         body.UnitKey,
		Amount:          body.Amount,
		DurationSeconds: body.DurationSeconds,
		Tags:            tags,
	}
	score, err := s.application.ModerationScorePreview(ctx, request.ContestId, request.UserId, request.LogId, params)
	if err != nil {
		s.logOperationError(ctx, "preview contest entry score", err)
		return nil, err
	}
	var response openapi.ModerationScorePreview200JSONResponse
	response.Body.Score = score.Score
	response.Body.Revision = score.Revision
	response.Headers.CacheControl = pointer(privateNoStore)
	return response, nil
}

func moderationTags(items []*string) ([]string, error) {
	if len(items) > 10 {
		return nil, errx.NewInvalidInputError("tags must contain at most 10 items")
	}
	tags, err := scorePreviewTags(items)
	if err != nil {
		return nil, err
	}
	for _, tag := range tags {
		if utf8.RuneCountInString(tag) > 50 {
			return nil, errx.NewInvalidInputError("tags must contain at most 50 characters per item")
		}
	}

	return tags, nil
}

func (s *server) ModerationLogCorrection(
	ctx context.Context,
	request openapi.ModerationLogCorrectionRequestObject,
) (openapi.ModerationLogCorrectionResponseObject, error) {
	body := request.Body
	if len(body.Revision) != 64 {
		return nil, errx.NewInvalidInputError("revision must be 64 characters")
	}
	tags, err := moderationTags(body.Tags)
	if err != nil {
		return nil, err
	}
	params := api.LogCorrection{
		ModerationScoreParameters: api.ModerationScoreParameters{
			UnitKey: body.UnitKey, Amount: body.Amount, DurationSeconds: body.DurationSeconds, Tags: tags,
		},
		Description: body.Description,
		Revision:    body.Revision,
	}
	err = s.application.ModerationLogCorrection(ctx, request.ContestId, request.UserId, request.LogId, params)
	if err != nil {
		s.logOperationError(ctx, "correct contest entry", err)
		return nil, err
	}
	return openapi.ModerationLogCorrection204Response{}, nil
}
