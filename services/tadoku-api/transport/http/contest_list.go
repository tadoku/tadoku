package http

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ImmersionContestList(
	ctx context.Context,
	request openapi.ImmersionContestListRequestObject,
) (openapi.ImmersionContestListResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 10, 100)
	if err != nil {
		return nil, err
	}

	parameters := api.ListContestsParameters{Official: true, Page: page}
	if request.Params.IncludeDeleted != nil {
		parameters.IncludeDeleted = *request.Params.IncludeDeleted
	}
	if request.Params.Official != nil {
		parameters.Official = *request.Params.Official
	}
	if request.Params.UserId != nil {
		parameters.UserID = request.Params.UserId
	}
	if request.Params.Upcoming != nil {
		parameters.Upcoming = *request.Params.Upcoming
	}

	result, err := s.application.ListContests(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "list contests", err)
		return nil, err
	}

	return openapi.ImmersionContestList200JSONResponse(contestListResponse(result)), nil
}

func (s *server) ModerationContestList(
	ctx context.Context,
	request openapi.ModerationContestListRequestObject,
) (openapi.ModerationContestListResponseObject, error) {
	page, err := paging.Parse(request.Params.PageSize, request.Params.Page, 10, 100)
	if err != nil {
		return nil, err
	}

	official := request.Params.Official == nil || *request.Params.Official
	result, err := s.application.ModerationContestList(ctx, official, page)
	if err != nil {
		s.logOperationError(ctx, "list contests for moderation", err)
		return nil, err
	}
	return openapi.ModerationContestList200JSONResponse{
		Body:    contestListResponse(result),
		Headers: openapi.ModerationContestList200ResponseHeaders{CacheControl: pointer(privateNoStore)},
	}, nil
}

func contestListResponse(result *api.ContestList) openapi.ImmersionContests {
	response := openapi.ImmersionContests{
		Contests:      make([]openapi.ImmersionContest, 0, len(result.Contests)),
		NextPageToken: result.NextPageToken,
		TotalSize:     result.TotalSize,
	}
	for i := range result.Contests {
		response.Contests = append(response.Contests, contestResponse(&result.Contests[i]))
	}
	return response
}
