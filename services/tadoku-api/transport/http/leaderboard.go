package http

import (
	"context"
	"errors"
	"slices"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ImmersionContestFetchLeaderboard(ctx context.Context, request openapi.ImmersionContestFetchLeaderboardRequestObject) (openapi.ImmersionContestFetchLeaderboardResponseObject, error) {
	board, err := requestFromParams(
		request.Params.PageSize,
		request.Params.Page,
		withAliases(
			leaderboardFilters(request.Params.Language, request.Params.Activity, request.Params.Tag),
			request.Params.LanguageCode,
			request.Params.ActivityId,
		),
	)
	if err != nil {
		return nil, err
	}

	result, err := s.application.FetchContestLeaderboard(ctx, api.ContestLeaderboardRequest{
		ContestID: request.Id,
		Request:   board,
	})
	if err != nil {
		s.logOperationError(ctx, "fetch contest leaderboard", err)
		return nil, err
	}
	return openapi.ImmersionContestFetchLeaderboard200JSONResponse(responseLeaderboard(result)), nil
}

func (s *server) ImmersionContestFetchLeaderboardEntry(
	ctx context.Context,
	request openapi.ImmersionContestFetchLeaderboardEntryRequestObject,
) (openapi.ImmersionContestFetchLeaderboardEntryResponseObject, error) {
	entry, err := s.application.FetchContestLeaderboardEntry(ctx, api.ContestLeaderboardEntryRequest{
		ContestID: request.Id,
		UserID:    request.UserId,
	})
	if errors.Is(err, api.ErrLeaderboardEntryNotFound) {
		return openapi.ImmersionContestFetchLeaderboardEntry204Response{}, nil
	}
	if err != nil {
		s.logOperationError(ctx, "fetch contest leaderboard entry", err)
		return nil, err
	}

	return openapi.ImmersionContestFetchLeaderboardEntry200JSONResponse(responseLeaderboardEntry(*entry)), nil
}

func (s *server) ImmersionFetchLeaderboardForYear(ctx context.Context, request openapi.ImmersionFetchLeaderboardForYearRequestObject) (openapi.ImmersionFetchLeaderboardForYearResponseObject, error) {
	board, err := requestFromParams(
		request.Params.PageSize,
		request.Params.Page,
		withAliases(
			leaderboardFilters(request.Params.Language, request.Params.Activity, request.Params.Tag),
			request.Params.LanguageCode,
			request.Params.ActivityId,
		),
	)
	if err != nil {
		return nil, err
	}

	result, err := s.application.FetchYearlyLeaderboard(ctx, api.YearlyLeaderboardRequest{
		Year:    request.Year,
		Request: board,
	})
	if err != nil {
		s.logOperationError(ctx, "fetch yearly leaderboard", err)
		return nil, err
	}
	return openapi.ImmersionFetchLeaderboardForYear200JSONResponse(responseLeaderboard(result)), nil
}

func (s *server) ImmersionFetchLeaderboardGlobal(ctx context.Context, request openapi.ImmersionFetchLeaderboardGlobalRequestObject) (openapi.ImmersionFetchLeaderboardGlobalResponseObject, error) {
	board, err := requestFromParams(
		request.Params.PageSize,
		request.Params.Page,
		withAliases(
			leaderboardFilters(request.Params.Language, request.Params.Activity, request.Params.Tag),
			request.Params.LanguageCode,
			request.Params.ActivityId,
		),
	)
	if err != nil {
		return nil, err
	}

	result, err := s.application.FetchGlobalLeaderboard(ctx, board)
	if err != nil {
		s.logOperationError(ctx, "fetch global leaderboard", err)
		return nil, err
	}
	return openapi.ImmersionFetchLeaderboardGlobal200JSONResponse(responseLeaderboard(result)), nil
}

func (s *server) ImmersionContestFetchLeaderboardFacets(
	ctx context.Context,
	request openapi.ImmersionContestFetchLeaderboardFacetsRequestObject,
) (openapi.ImmersionContestFetchLeaderboardFacetsResponseObject, error) {
	facets, err := s.application.FetchContestLeaderboardFacets(ctx, api.ContestLeaderboardFacetsRequest{
		ContestID: request.Id,
		Filters:   leaderboardFilters(request.Params.Language, request.Params.Activity, request.Params.Tag),
	})
	if err != nil {
		s.logOperationError(ctx, "fetch contest leaderboard facets", err)
		return nil, err
	}
	return openapi.ImmersionContestFetchLeaderboardFacets200JSONResponse(responseLeaderboardFacets(facets)), nil
}

func (s *server) ImmersionFetchLeaderboardFacetsForYear(
	ctx context.Context,
	request openapi.ImmersionFetchLeaderboardFacetsForYearRequestObject,
) (openapi.ImmersionFetchLeaderboardFacetsForYearResponseObject, error) {
	facets, err := s.application.FetchYearlyLeaderboardFacets(ctx, api.YearlyLeaderboardFacetsRequest{
		Year:    request.Year,
		Filters: leaderboardFilters(request.Params.Language, request.Params.Activity, request.Params.Tag),
	})
	if err != nil {
		s.logOperationError(ctx, "fetch yearly leaderboard facets", err)
		return nil, err
	}
	return openapi.ImmersionFetchLeaderboardFacetsForYear200JSONResponse(responseLeaderboardFacets(facets)), nil
}

func (s *server) ImmersionFetchLeaderboardFacetsGlobal(
	ctx context.Context,
	request openapi.ImmersionFetchLeaderboardFacetsGlobalRequestObject,
) (openapi.ImmersionFetchLeaderboardFacetsGlobalResponseObject, error) {
	facets, err := s.application.FetchGlobalLeaderboardFacets(
		ctx,
		leaderboardFilters(request.Params.Language, request.Params.Activity, request.Params.Tag),
	)
	if err != nil {
		s.logOperationError(ctx, "fetch global leaderboard facets", err)
		return nil, err
	}
	return openapi.ImmersionFetchLeaderboardFacetsGlobal200JSONResponse(responseLeaderboardFacets(facets)), nil
}

func leaderboardFilters(languages *[]string, activities *[]int, tags *[]string) api.LeaderboardFilters {
	var filters api.LeaderboardFilters
	if languages != nil {
		filters.LanguageCodes = *languages
	}
	if activities != nil {
		filters.ActivityIDs = *activities
	}
	if tags != nil {
		filters.Tags = *tags
	}
	return filters
}

// withAliases adds the deprecated language_code and activity_id values; an empty language_code filters nothing.
func withAliases(filters api.LeaderboardFilters, languageCode *string, activityID *int32) api.LeaderboardFilters {
	if languageCode != nil && *languageCode != "" {
		filters.LanguageCodes = append(slices.Clone(filters.LanguageCodes), *languageCode)
	}
	if activityID != nil {
		filters.ActivityIDs = append(slices.Clone(filters.ActivityIDs), int(*activityID))
	}
	return filters
}

func requestFromParams(pageSize, page *int, filters api.LeaderboardFilters) (api.LeaderboardRequest, error) {
	parsed, err := paging.Parse(pageSize, page, 25, 100)
	if err != nil {
		return api.LeaderboardRequest{}, err
	}
	return api.LeaderboardRequest{Filters: filters, Page: parsed}, nil
}

func responseLeaderboardFacets(facets *api.LeaderboardFacets) openapi.ImmersionLeaderboardFacets {
	response := openapi.ImmersionLeaderboardFacets{
		Languages:  make([]openapi.ImmersionLeaderboardLanguageFacet, len(facets.Languages)),
		Activities: make([]openapi.ImmersionLeaderboardActivityFacet, len(facets.Activities)),
		Tags:       make([]openapi.ImmersionLeaderboardTagFacet, len(facets.Tags)),
	}
	for i, facet := range facets.Languages {
		response.Languages[i] = openapi.ImmersionLeaderboardLanguageFacet{
			Code:         facet.Code,
			Participants: facet.Participants,
		}
	}
	for i, facet := range facets.Activities {
		response.Activities[i] = openapi.ImmersionLeaderboardActivityFacet{
			Id:           facet.ID,
			Participants: facet.Participants,
		}
	}
	for i, facet := range facets.Tags {
		response.Tags[i] = openapi.ImmersionLeaderboardTagFacet{Tag: facet.Tag, Participants: facet.Participants}
	}
	return response
}

func responseLeaderboard(result *api.Leaderboard) openapi.ImmersionLeaderboard {
	response := openapi.ImmersionLeaderboard{
		Entries:       make([]openapi.ImmersionLeaderboardEntry, len(result.Entries)),
		TotalSize:     result.TotalSize,
		NextPageToken: result.NextPageToken,
	}
	for i, entry := range result.Entries {
		response.Entries[i] = responseLeaderboardEntry(entry)
	}
	return response
}

func responseLeaderboardEntry(entry api.LeaderboardEntry) openapi.ImmersionLeaderboardEntry {
	return openapi.ImmersionLeaderboardEntry{
		Rank:            entry.Rank,
		UserId:          entry.UserID,
		UserDisplayName: entry.UserDisplayName,
		Score:           entry.Score,
		IsTie:           entry.IsTie,
	}
}
