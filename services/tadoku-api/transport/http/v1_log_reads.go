package http

import (
	"context"
	"strconv"

	"github.com/oapi-codegen/nullable"
	openapi_types "github.com/oapi-codegen/runtime/types"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	v1 "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/v1"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

// LogList shares ImmersionProfileListLogs for the token's user; page_token is the page number that operation pages by.
func (s v1Server) LogList(ctx context.Context, request v1.LogListRequestObject) (v1.LogListResponseObject, error) {
	userID, err := identity.RequireActorID(ctx)
	if err != nil {
		return nil, err
	}
	var number *int
	if token := request.Params.PageToken; token != nil && *token != "" {
		parsed, err := strconv.Atoi(*token)
		if err != nil || parsed < 0 {
			return nil, errx.NewInvalidInputError("page_token must be a next_page_token")
		}
		number = &parsed
	}
	page, err := paging.Parse(request.Params.PageSize, number, 50, 100)
	if err != nil {
		return nil, err
	}

	result, err := s.application.ListUserLogs(ctx, api.UserLogsParameters{UserID: userID, Page: page})
	if err != nil {
		s.logOperationError(ctx, "list v1 logs", err)
		return nil, err
	}

	response := v1.LogList200JSONResponse{
		Logs:          make([]v1.Log, 0, len(result.Logs)),
		NextPageToken: result.NextPageToken,
	}
	for _, log := range result.Logs {
		response.Logs = append(response.Logs, v1Log(log))
	}
	return response, nil
}

// LogGet shares ImmersionLogFindByID, answering 404 for a log that is not the token user's own or is deleted.
func (s v1Server) LogGet(ctx context.Context, request v1.LogGetRequestObject) (v1.LogGetResponseObject, error) {
	userID, err := identity.RequireActorID(ctx)
	if err != nil {
		return nil, err
	}
	log, err := s.application.FindLog(ctx, request.LogId)
	if err != nil {
		s.logOperationError(ctx, "get v1 log", err)
		return nil, err
	}
	if log.UserID != userID || log.Deleted {
		return nil, errx.NewNotFoundError("log not found")
	}
	return v1.LogGet200JSONResponse(v1Log(*log)), nil
}

// LogExport shares ImmersionLogExport.
func (s v1Server) LogExport(
	ctx context.Context,
	request v1.LogExportRequestObject,
) (v1.LogExportResponseObject, error) {
	if !request.Params.Format.Valid() {
		return nil, errx.NewInvalidInputError("format must be csv or json")
	}
	logs, err := s.application.ExportOwnLogs(ctx)
	if err != nil {
		s.logOperationError(ctx, "export v1 logs", err)
		return nil, err
	}

	disposition := `attachment; filename="tadoku-logs.` + string(request.Params.Format) + `"`
	headers := v1.LogExport200ResponseHeaders{ContentDisposition: &disposition}
	if request.Params.Format == v1.Csv {
		body, err := logExportCSV(logs)
		if err != nil {
			s.logOperationError(ctx, "export v1 logs as csv", err)
			return nil, errx.NewInternalError("failed to encode log export as csv")
		}
		return v1.LogExport200TextcsvResponse{Body: body, Headers: headers, ContentLength: int64(body.Len())}, nil
	}

	internal := logExportJSON(logs)
	body := v1.LogExport{Logs: make([]v1.LogExportEntry, 0, len(internal.Logs))}
	for _, entry := range internal.Logs {
		body.Logs = append(body.Logs, v1.LogExportEntry(entry))
	}
	return v1.LogExport200JSONResponse{Body: body, Headers: headers}, nil
}

func v1Log(log api.Log) v1.Log {
	response := v1.Log{
		Id:              log.ID,
		Language:        v1.Language{Code: log.LanguageCode, Name: log.LanguageName},
		Activity:        v1.Activity{Id: log.Activity.ID, Name: log.Activity.Name},
		Amount:          nullable.NewNullNullable[float32](),
		Unit:            nullable.NewNullNullable[v1LogUnit](),
		DurationSeconds: nullable.NewNullNullable[int32](),
		Tags:            log.Tags,
		Description:     nullable.NewNullNullable[string](),
		Score:           log.Tracking.Score,
		CreatedAt:       log.CreatedAt,
	}
	if amount := log.Tracking.Amount; amount != nil {
		response.Amount.Set(amount.Value)
		response.Unit.Set(v1LogUnit{Key: amount.UnitKey, Name: log.UnitName})
	}
	if log.Tracking.DurationSeconds != nil {
		response.DurationSeconds.Set(*log.Tracking.DurationSeconds)
	}
	if log.Description != nil {
		response.Description.Set(*log.Description)
	}
	if response.Tags == nil {
		response.Tags = []string{}
	}
	response.Registrations = make([]v1LogRegistration, 0, len(log.Registrations))
	for _, registration := range log.Registrations {
		response.Registrations = append(response.Registrations, v1LogRegistration{
			RegistrationId: registration.RegistrationID,
			ContestId:      registration.ContestID,
			ContestTitle:   registration.Title,
		})
	}
	return response
}

type (
	v1LogUnit = struct {
		Key  string `json:"key"`
		Name string `json:"name"`
	}
	v1LogRegistration = struct {
		ContestId      openapi_types.UUID `json:"contest_id"`
		ContestTitle   string             `json:"contest_title"`
		RegistrationId openapi_types.UUID `json:"registration_id"`
	}
)
