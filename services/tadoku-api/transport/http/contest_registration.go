package http

import (
	"context"
	"errors"

	"github.com/oapi-codegen/nullable"
	openapiTypes "github.com/oapi-codegen/runtime/types"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ImmersionContestFindRegistration(
	ctx context.Context,
	request openapi.ImmersionContestFindRegistrationRequestObject,
) (openapi.ImmersionContestFindRegistrationResponseObject, error) {
	registration, err := s.application.FindContestRegistration(ctx, request.Id)
	if errors.Is(err, api.ErrContestRegistrationNotFound) {
		return openapi.ImmersionContestFindRegistration204Response{}, nil
	}
	if err != nil {
		s.logOperationError(ctx, "find contest registration", err)
		return nil, err
	}

	return openapi.ImmersionContestFindRegistration200JSONResponse(registrationResponse(registration)), nil
}

func (s *server) ImmersionContestFindOngoingRegistrations(
	ctx context.Context,
	_ openapi.ImmersionContestFindOngoingRegistrationsRequestObject,
) (openapi.ImmersionContestFindOngoingRegistrationsResponseObject, error) {
	registrations, err := s.application.ListOngoingContestRegistrations(ctx)
	if err != nil {
		s.logOperationError(ctx, "list ongoing contest registrations", err)
		return nil, err
	}

	return openapi.ImmersionContestFindOngoingRegistrations200JSONResponse(registrationListResponse(registrations)), nil
}

func (s *server) ImmersionContestListRegistrations(
	ctx context.Context,
	request openapi.ImmersionContestListRegistrationsRequestObject,
) (openapi.ImmersionContestListRegistrationsResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 50, 50)
	if err != nil {
		return nil, err
	}

	parameters := api.ListMyContestRegistrationsParameters{Page: page}
	registrations, err := s.application.ListMyContestRegistrations(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "list my contest registrations", err)
		return nil, err
	}

	return openapi.ImmersionContestListRegistrations200JSONResponse(registrationListResponse(registrations)), nil
}

func (s *server) ImmersionProfileYearlyContestRegistrationsByUserID(
	ctx context.Context,
	request openapi.ImmersionProfileYearlyContestRegistrationsByUserIDRequestObject,
) (openapi.ImmersionProfileYearlyContestRegistrationsByUserIDResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 50, 50)
	if err != nil {
		return nil, err
	}

	parameters := api.ListYearlyContestRegistrationsParameters{
		UserID: request.UserId,
		Year:   request.Year,
		Page:   page,
	}

	registrations, err := s.application.ListYearlyContestRegistrations(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "list yearly contest registrations", err)
		return nil, err
	}

	return openapi.ImmersionProfileYearlyContestRegistrationsByUserID200JSONResponse(registrationListResponse(registrations)), nil
}

func registrationListResponse(registrations *api.ContestRegistrationList) openapi.ImmersionContestRegistrations {
	response := openapi.ImmersionContestRegistrations{
		Registrations: make([]openapi.ImmersionContestRegistration, 0, len(registrations.Registrations)),
		TotalSize:     registrations.TotalSize,
		NextPageToken: registrations.NextPageToken,
	}
	for i := range registrations.Registrations {
		response.Registrations = append(response.Registrations, registrationResponse(&registrations.Registrations[i]))
	}

	return response
}

func (s *server) ImmersionContestRegistrationUpsert(
	ctx context.Context,
	request openapi.ImmersionContestRegistrationUpsertRequestObject,
) (openapi.ImmersionContestRegistrationUpsertResponseObject, error) {
	err := s.application.UpsertContestRegistration(ctx, api.ContestRegistrationUpsertParameters{
		ContestID:     request.Id,
		LanguageCodes: request.Body.LanguageCodes,
	})
	if err != nil {
		s.logOperationError(ctx, "upsert contest registration", err)
		return nil, err
	}

	return openapi.ImmersionContestRegistrationUpsert200Response{}, nil
}

func registrationResponse(registration *api.ContestRegistration) openapi.ImmersionContestRegistration {
	response := openapi.ImmersionContestRegistration{
		ContestId:       registration.ContestID,
		Id:              &registration.ID,
		Languages:       make([]openapi.ImmersionLanguage, 0, len(registration.Languages)),
		UserDisplayName: registration.UserDisplayName,
		UserId:          registration.UserID,
	}

	for _, language := range registration.Languages {
		response.Languages = append(response.Languages, openapi.ImmersionLanguage{
			Code: language.Code,
			Name: language.Name,
		})
	}

	if registration.Contest == nil {
		return response
	}

	contest := registration.Contest
	allowedLanguages := make([]openapi.ImmersionLanguage, 0, len(contest.AllowedLanguages))
	for _, language := range contest.AllowedLanguages {
		allowedLanguages = append(allowedLanguages, openapi.ImmersionLanguage{Code: language.Code, Name: language.Name})
	}
	response.Contest = &openapi.ImmersionContestView{
		AllowedActivities:    make([]openapi.ImmersionActivity, 0, len(contest.AllowedActivities)),
		AllowedLanguages:     nullable.NewNullableWithValue(allowedLanguages),
		ContestEnd:           openapiTypes.Date{Time: contest.ContestEnd},
		ContestStart:         openapiTypes.Date{Time: contest.ContestStart},
		Description:          contest.Description,
		Id:                   &contest.ID,
		Official:             contest.Official,
		OwnerUserDisplayName: &contest.OwnerUserDisplayName,
		OwnerUserId:          &contest.OwnerUserID,
		Private:              contest.Private,
		RegistrationEnd:      openapiTypes.Date{Time: contest.RegistrationEnd},
		Title:                contest.Title,
	}
	for _, activity := range contest.AllowedActivities {
		inputType := openapi.ImmersionActivityInputType(activity.InputType)
		response.Contest.AllowedActivities = append(response.Contest.AllowedActivities, openapi.ImmersionActivity{
			Id:        activity.ID,
			InputType: &inputType,
			Name:      activity.Name,
		})
	}

	return response
}
