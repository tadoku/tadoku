package http

import (
	"context"

	openapi_types "github.com/oapi-codegen/runtime/types"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	v1 "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/v1"
)

// LogCreate shares ImmersionLogCreate.
func (s v1Server) LogCreate(
	ctx context.Context,
	request v1.LogCreateRequestObject,
) (v1.LogCreateResponseObject, error) {
	body := request.Body
	parameters := api.LogCreateParameters{
		UnitKey:         body.UnitKey,
		ActivityID:      body.ActivityId,
		LanguageCode:    body.LanguageCode,
		Amount:          body.Amount,
		DurationSeconds: body.DurationSeconds,
		Tags:            body.Tags,
		Description:     body.Description,
	}
	if body.RegistrationIds != nil {
		parameters.RegistrationIDs = *body.RegistrationIds
	}
	created, err := s.application.CreateLog(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "create v1 log", err)
		return nil, err
	}
	return v1.LogCreate201JSONResponse(v1Log(*created)), nil
}

// LogUpdate shares ImmersionLogUpdate.
func (s v1Server) LogUpdate(
	ctx context.Context,
	request v1.LogUpdateRequestObject,
) (v1.LogUpdateResponseObject, error) {
	body := request.Body
	updated, err := s.application.UpdateLog(ctx, api.LogUpdateParameters{
		ID:              request.LogId,
		LanguageCode:    body.LanguageCode,
		UnitKey:         body.UnitKey,
		Amount:          body.Amount,
		DurationSeconds: body.DurationSeconds,
		Tags:            body.Tags,
		Description:     body.Description,
	})
	if err != nil {
		s.logOperationError(ctx, "update v1 log", err)
		return nil, err
	}
	return v1.LogUpdate200JSONResponse(v1Log(*updated)), nil
}

// LogDelete shares ImmersionLogDeleteByID.
func (s v1Server) LogDelete(
	ctx context.Context,
	request v1.LogDeleteRequestObject,
) (v1.LogDeleteResponseObject, error) {
	if err := s.application.DeleteLog(ctx, request.LogId); err != nil {
		s.logOperationError(ctx, "delete v1 log", err)
		return nil, err
	}
	return v1.LogDelete204Response{}, nil
}

// LogContestRegistrationsUpdate shares ImmersionLogContestRegistrationUpdate.
func (s v1Server) LogContestRegistrationsUpdate(
	ctx context.Context,
	request v1.LogContestRegistrationsUpdateRequestObject,
) (v1.LogContestRegistrationsUpdateResponseObject, error) {
	updated, err := s.application.UpdateLogContestRegistrations(ctx, request.LogId, request.Body.RegistrationIds)
	if err != nil {
		s.logOperationError(ctx, "update v1 log contest registrations", err)
		return nil, err
	}
	return v1.LogContestRegistrationsUpdate200JSONResponse(v1Log(*updated)), nil
}

// LogScorePreview shares ImmersionScorePreview.
func (s v1Server) LogScorePreview(
	ctx context.Context,
	request v1.LogScorePreviewRequestObject,
) (v1.LogScorePreviewResponseObject, error) {
	body := request.Body
	parameters := api.ScorePreviewParameters{
		UnitKey:         body.UnitKey,
		ActivityID:      body.ActivityId,
		LanguageCode:    body.LanguageCode,
		Amount:          body.Amount,
		DurationSeconds: body.DurationSeconds,
		Tags:            body.Tags,
	}
	if body.RegistrationIds != nil {
		parameters.RegistrationIDs = *body.RegistrationIds
	}
	result, err := s.application.PreviewScore(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "preview v1 log score", err)
		return nil, err
	}
	response := v1.LogScorePreview200JSONResponse{
		Score:         result.Platform.Score,
		Registrations: make([]v1ScorePreviewRegistration, 0, len(result.Contests)),
	}
	for _, contest := range result.Contests {
		response.Registrations = append(response.Registrations, v1ScorePreviewRegistration{
			RegistrationId: contest.RegistrationID,
			ContestId:      contest.ContestID,
			Score:          contest.Estimate.Score,
		})
	}
	return response, nil
}

type v1ScorePreviewRegistration = struct {
	ContestId      openapi_types.UUID `json:"contest_id"`
	RegistrationId openapi_types.UUID `json:"registration_id"`
	Score          float32            `json:"score"`
}
