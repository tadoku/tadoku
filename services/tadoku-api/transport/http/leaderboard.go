package http

import (
	"context"
	"errors"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ImmersionContestFetchLeaderboard(ctx context.Context, request openapi.ImmersionContestFetchLeaderboardRequestObject) (openapi.ImmersionContestFetchLeaderboardResponseObject, error) {
	board, err := requestFromParams(
		request.Params.PageSize,
		request.Params.Page,
		request.Params.LanguageCode,
		request.Params.ActivityId,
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
		request.Params.LanguageCode,
		request.Params.ActivityId,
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
		request.Params.LanguageCode,
		request.Params.ActivityId,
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

func requestFromParams(pageSize, page *int, languageCode *string, activityID *int32) (api.LeaderboardRequest, error) {
	parsed, err := paging.Parse(pageSize, page, 25, 100)
	if err != nil {
		return api.LeaderboardRequest{}, err
	}
	return api.LeaderboardRequest{LanguageCode: languageCode, ActivityID: activityID, Page: parsed}, nil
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
