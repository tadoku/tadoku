package http

import (
	"context"

	openapiTypes "github.com/oapi-codegen/runtime/types"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ImmersionLogFindByID(ctx context.Context, request openapi.ImmersionLogFindByIDRequestObject) (openapi.ImmersionLogFindByIDResponseObject, error) {
	log, err := s.application.FindLog(ctx, request.Id)
	if err != nil {
		s.logOperationError(ctx, "find log", err)
		return nil, err
	}

	response := logDetailResponse(*log)
	return openapi.ImmersionLogFindByID200JSONResponse(response), nil
}

func logDetailResponse(log api.Log) openapi.ImmersionLog {
	response := logResponse(log)
	if amount := log.Tracking.Amount; amount != nil && amount.UnitKey != "" {
		response.UnitKey = &amount.UnitKey
	}
	if response.Registrations == nil {
		response.Registrations = &[]openapi.ImmersionContestRegistrationReference{}
	}
	return response
}

func registrationsResponse(log api.Log) *[]openapi.ImmersionContestRegistrationReference {
	if log.Registrations == nil {
		return nil
	}

	refs := make([]openapi.ImmersionContestRegistrationReference, 0, len(log.Registrations))
	for _, ref := range log.Registrations {
		refs = append(refs, openapi.ImmersionContestRegistrationReference{
			ContestId:            ref.ContestID,
			ContestEnd:           openapiTypes.Date{Time: ref.ContestEnd},
			RegistrationId:       ref.RegistrationID,
			Title:                ref.Title,
			OwnerUserDisplayName: &ref.OwnerUserDisplayName,
			Official:             &ref.Official,
			Score:                &ref.Score,
		})
	}
	return &refs
}

func (s *server) ImmersionProfileListLogs(ctx context.Context, request openapi.ImmersionProfileListLogsRequestObject) (openapi.ImmersionProfileListLogsResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 50, 100)
	if err != nil {
		return nil, err
	}

	parameters := api.UserLogsParameters{UserID: request.UserId, Page: page}
	if request.Params.IncludeDeleted != nil {
		parameters.IncludeDeleted = *request.Params.IncludeDeleted
	}
	if request.Params.Date != nil {
		parameters.CreatedOn = &request.Params.Date.Time
	}

	result, err := s.application.ListUserLogs(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "list user logs", err)
		return nil, err
	}

	return openapi.ImmersionProfileListLogs200JSONResponse(logListResponse(result)), nil
}

func (s *server) ImmersionContestListLogs(ctx context.Context, request openapi.ImmersionContestListLogsRequestObject) (openapi.ImmersionContestListLogsResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 50, 100)
	if err != nil {
		return nil, err
	}

	parameters := api.ContestLogsParameters{
		ContestID: request.Id,
		UserID:    request.Params.UserId,
		Filters:   logFilters(request.Params.Language, request.Params.Activity, request.Params.Tag),
		Page:      page,
	}
	if request.Params.IncludeDeleted != nil {
		parameters.IncludeDeleted = *request.Params.IncludeDeleted
	}

	result, err := s.application.ListContestLogs(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "list contest logs", err)
		return nil, err
	}

	return openapi.ImmersionContestListLogs200JSONResponse(logListResponse(result)), nil
}

func logFilters(languageCodes *[]string, activityIDs *[]int, tags *[]string) api.LogFilters {
	filters := api.LogFilters{}
	if languageCodes != nil {
		filters.LanguageCodes = *languageCodes
	}
	if activityIDs != nil {
		filters.ActivityIDs = *activityIDs
	}
	if tags != nil {
		filters.Tags = *tags
	}
	return filters
}

func logListResponse(result *api.LogList) openapi.ImmersionLogs {
	response := openapi.ImmersionLogs{
		Logs:          make([]openapi.ImmersionLog, 0, len(result.Logs)),
		TotalSize:     result.TotalSize,
		NextPageToken: result.NextPageToken,
	}
	for _, log := range result.Logs {
		response.Logs = append(response.Logs, logResponse(log))
	}
	return response
}

func logResponse(log api.Log) openapi.ImmersionLog {
	inputType := openapi.ImmersionActivityInputType(log.Activity.InputType)
	var amount, modifier float32
	if log.Tracking.Amount != nil {
		amount = log.Tracking.Amount.Value
		modifier = log.Tracking.Amount.Modifier
	}
	return openapi.ImmersionLog{
		Id: log.ID,
		Activity: openapi.ImmersionActivity{
			Id:        log.Activity.ID,
			Name:      log.Activity.Name,
			InputType: &inputType,
		},
		Language: openapi.ImmersionLanguage{
			Code: log.LanguageCode,
			Name: log.LanguageName,
		},
		Amount:          amount,
		Modifier:        &modifier,
		Score:           log.Tracking.Score,
		DurationSeconds: log.Tracking.DurationSeconds,
		Tags:            log.Tags,
		UnitName:        log.UnitName,
		UserId:          log.UserID,
		UserDisplayName: log.UserDisplayName,
		CreatedAt:       log.CreatedAt,
		Deleted:         log.Deleted,
		Description:     log.Description,
		Registrations:   registrationsResponse(log),
	}
}
