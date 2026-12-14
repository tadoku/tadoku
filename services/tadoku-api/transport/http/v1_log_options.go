package http

import (
	"context"

	"github.com/oapi-codegen/nullable"
	openapi_types "github.com/oapi-codegen/runtime/types"
	v1 "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/v1"
)

// LogOptionsGet shares ImmersionLogGetConfigurations.
func (s v1Server) LogOptionsGet(
	ctx context.Context,
	_ v1.LogOptionsGetRequestObject,
) (v1.LogOptionsGetResponseObject, error) {
	options, err := s.application.LogConfigurationOptions(ctx)
	if err != nil {
		s.logOperationError(ctx, "get v1 log options", err)
		return nil, err
	}

	response := v1.LogOptionsGet200JSONResponse{
		Languages:  make([]v1.Language, 0, len(options.Languages)),
		Activities: make([]v1LogOptionsActivity, 0, len(options.Activities)),
		Units:      make([]v1LogOptionsUnit, 0, len(options.Units)),
	}
	for _, language := range options.Languages {
		response.Languages = append(response.Languages, v1.Language{Code: language.Code, Name: language.Name})
	}
	for _, activity := range options.Activities {
		response.Activities = append(response.Activities, v1LogOptionsActivity{
			Id:        activity.ID,
			Name:      activity.Name,
			InputType: string(activity.InputType),
		})
	}
	for _, unit := range options.Units {
		languageCode := nullable.NewNullNullable[string]()
		if unit.LanguageCode != nil {
			languageCode.Set(*unit.LanguageCode)
		}
		response.Units = append(response.Units, v1LogOptionsUnit{
			ActivityId:   unit.ActivityID,
			Key:          unit.Key,
			Name:         unit.Name,
			LanguageCode: languageCode,
		})
	}
	return response, nil
}

// ContestRegistrationList shares ImmersionContestFindOngoingRegistrations.
func (s v1Server) ContestRegistrationList(
	ctx context.Context,
	_ v1.ContestRegistrationListRequestObject,
) (v1.ContestRegistrationListResponseObject, error) {
	registrations, err := s.application.ListOngoingContestRegistrations(ctx)
	if err != nil {
		s.logOperationError(ctx, "list v1 contest registrations", err)
		return nil, err
	}

	response := v1.ContestRegistrationList200JSONResponse{
		Registrations: make([]v1ContestRegistration, 0, len(registrations.Registrations)),
	}
	for _, registration := range registrations.Registrations {
		entry := v1ContestRegistration{Id: registration.ID, LanguageCodes: registration.LanguageCodes}
		if entry.LanguageCodes == nil {
			entry.LanguageCodes = []string{}
		}
		entry.Contest.ActivityIds = []int32{}
		if contest := registration.Contest; contest != nil {
			entry.Contest.Id = contest.ID
			entry.Contest.Title = contest.Title
			entry.Contest.Official = contest.Official
			entry.Contest.StartDate = openapi_types.Date{Time: contest.ContestStart}
			entry.Contest.EndDate = openapi_types.Date{Time: contest.ContestEnd}
			for _, activity := range contest.AllowedActivities {
				entry.Contest.ActivityIds = append(entry.Contest.ActivityIds, activity.ID)
			}
		}
		response.Registrations = append(response.Registrations, entry)
	}
	return response, nil
}

type (
	v1LogOptionsActivity = struct {
		Id        int32  `json:"id"`
		InputType string `json:"input_type"`
		Name      string `json:"name"`
	}
	v1LogOptionsUnit = struct {
		ActivityId   int32                     `json:"activity_id"`
		Key          string                    `json:"key"`
		LanguageCode nullable.Nullable[string] `json:"language_code"`
		Name         string                    `json:"name"`
	}
	v1ContestRegistration = struct {
		Contest struct {
			ActivityIds []int32            `json:"activity_ids"`
			EndDate     openapi_types.Date `json:"end_date"`
			Id          openapi_types.UUID `json:"id"`
			Official    bool               `json:"official"`
			StartDate   openapi_types.Date `json:"start_date"`
			Title       string             `json:"title"`
		} `json:"contest"`
		Id            openapi_types.UUID `json:"id"`
		LanguageCodes []string           `json:"language_codes"`
	}
)
