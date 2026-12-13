package http

import (
	"context"

	openapiTypes "github.com/oapi-codegen/runtime/types"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
)

func (s *server) ImmersionProfileFindByUserID(ctx context.Context, request openapi.ImmersionProfileFindByUserIDRequestObject) (openapi.ImmersionProfileFindByUserIDResponseObject, error) {
	result, err := s.application.FindProfile(ctx, request.UserId)
	if err != nil {
		s.logOperationError(ctx, "FindProfile", err)
		return nil, err
	}

	return openapi.ImmersionProfileFindByUserID200JSONResponse(openapi.ImmersionUserProfile{
		Id:          request.UserId,
		DisplayName: result.DisplayName,
		CreatedAt:   result.CreatedAt,
	}), nil
}

func (s *server) ImmersionProfileYearlyActivityByUserID(ctx context.Context, request openapi.ImmersionProfileYearlyActivityByUserIDRequestObject) (openapi.ImmersionProfileYearlyActivityByUserIDResponseObject, error) {
	result, err := s.application.YearlyActivity(ctx, request.UserId, request.Year)
	if err != nil {
		s.logOperationError(ctx, "YearlyActivity", err)
		return nil, err
	}

	response := openapi.ImmersionUserActivity{
		TotalUpdates: result.TotalUpdates,
		Scores:       make([]openapi.ImmersionUserActivityScore, 0, len(result.Scores)),
	}
	for _, score := range result.Scores {
		response.Scores = append(response.Scores, openapi.ImmersionUserActivityScore{
			Date:  openapiTypes.Date{Time: score.Date},
			Score: score.Score,
		})
	}

	return openapi.ImmersionProfileYearlyActivityByUserID200JSONResponse(response), nil
}

func (s *server) ImmersionProfileYearlyScoresByUserID(ctx context.Context, request openapi.ImmersionProfileYearlyScoresByUserIDRequestObject) (openapi.ImmersionProfileYearlyScoresByUserIDResponseObject, error) {
	result, err := s.application.YearlyScores(ctx, request.UserId, request.Year)
	if err != nil {
		s.logOperationError(ctx, "YearlyScores", err)
		return nil, err
	}

	response := openapi.ImmersionProfileScores{
		OverallScore: result.OverallScore,
		Scores:       make([]openapi.ImmersionScore, 0, len(result.Scores)),
	}
	for _, score := range result.Scores {
		response.Scores = append(response.Scores, openapi.ImmersionScore{
			LanguageCode: score.LanguageCode,
			LanguageName: &score.LanguageName,
			Score:        score.Score,
		})
	}

	return openapi.ImmersionProfileYearlyScoresByUserID200JSONResponse(response), nil
}

func (s *server) ImmersionProfileYearlyActivitySplitByUserID(ctx context.Context, request openapi.ImmersionProfileYearlyActivitySplitByUserIDRequestObject) (openapi.ImmersionProfileYearlyActivitySplitByUserIDResponseObject, error) {
	result, err := s.application.YearlyActivitySplit(ctx, request.UserId, request.Year)
	if err != nil {
		s.logOperationError(ctx, "YearlyActivitySplit", err)
		return nil, err
	}

	response := openapi.ImmersionActivitySplit{Activities: make([]openapi.ImmersionActivitySplitScore, 0, len(result))}
	for _, score := range result {
		response.Activities = append(response.Activities, openapi.ImmersionActivitySplitScore{
			ActivityId:   score.ActivityID,
			ActivityName: score.ActivityName,
			Score:        score.Score,
		})
	}

	return openapi.ImmersionProfileYearlyActivitySplitByUserID200JSONResponse(response), nil
}

func (s *server) ImmersionProfileFetchSummary(
	ctx context.Context,
	request openapi.ImmersionProfileFetchSummaryRequestObject,
) (openapi.ImmersionProfileFetchSummaryResponseObject, error) {
	filters := logFilters(request.Params.Language, request.Params.Activity, request.Params.Tag)
	result, err := s.application.ProfileSummary(ctx, request.UserId, request.Params.Year, filters)
	if err != nil {
		s.logOperationError(ctx, "profile summary", err)
		return nil, err
	}

	common := profileSummaryResponse(result.ContestProfileSummary)
	response := openapi.ImmersionProfileFetchSummary200JSONResponse{
		Score:      common.Score,
		LogCount:   common.LogCount,
		ActiveDays: common.ActiveDays,
		BestDay:    common.BestDay,
		Languages:  common.Languages,
		Activities: common.Activities,
		Tags:       common.Tags,
		Days:       make([]openapi.ImmersionUserActivityScore, 0, len(result.Calendar)),
		Months:     periodResponse(result.Months),
		Years:      periodResponse(result.Years),
	}
	for _, day := range result.Calendar {
		response.Days = append(response.Days, openapi.ImmersionUserActivityScore{
			Date:  openapiTypes.Date{Time: day.Date},
			Score: day.Score,
		})
	}
	return response, nil
}
