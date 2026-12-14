package http

import (
	"context"

	openapi_types "github.com/oapi-codegen/runtime/types"
	v1 "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/v1"
)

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

	var response v1.ContestRegistrationList200JSONResponse
	initV1List(&response.Registrations, len(registrations.Registrations))
	for i, registration := range registrations.Registrations {
		entry := &response.Registrations[i]
		entry.Id = registration.ID
		entry.LanguageCodes = registration.LanguageCodes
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
	}
	return response, nil
}
