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

	var response v1.LogOptionsGet200JSONResponse
	response.Languages = make([]v1.Language, len(options.Languages))
	for i, language := range options.Languages {
		response.Languages[i] = v1.Language{Code: language.Code, Name: language.Name}
	}
	initV1List(&response.Activities, len(options.Activities))
	for i, activity := range options.Activities {
		entry := &response.Activities[i]
		entry.Id = activity.ID
		entry.Name = activity.Name
		entry.InputType = string(activity.InputType)
	}
	initV1List(&response.Units, len(options.Units))
	for i, unit := range options.Units {
		entry := &response.Units[i]
		entry.ActivityId = unit.ActivityID
		entry.Key = unit.Key
		entry.Name = unit.Name
		entry.LanguageCode = nullable.NewNullNullable[string]()
		if unit.LanguageCode != nil {
			entry.LanguageCode.Set(*unit.LanguageCode)
		}
	}
	return response, nil
}
