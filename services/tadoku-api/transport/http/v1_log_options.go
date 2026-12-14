package http

import (
	"context"

	"github.com/oapi-codegen/nullable"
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
)
