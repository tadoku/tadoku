package http

import (
	"context"

	"github.com/google/uuid"
	"github.com/oapi-codegen/nullable"
	openapiTypes "github.com/oapi-codegen/runtime/types"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func (s *server) ProfileUserContestsParticipating(
	ctx context.Context,
	request openapi.ProfileUserContestsParticipatingRequestObject,
) (openapi.ProfileUserContestsParticipatingResponseObject, error) {
	parameters, err := userContestsParameters(request.Id, request.Params.PageSize, request.Params.Page, 20)
	if err != nil {
		return nil, err
	}

	page, err := s.application.ListUserParticipatingContests(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "list user participating contests", err)
		return nil, err
	}

	rows := make([]openapi.ProfileUserParticipatingContest, 0, len(page.Contests))
	for _, contest := range page.Contests {
		row := openapi.ProfileUserParticipatingContest{
			Id:            contest.ID,
			Title:         contest.Title,
			Official:      contest.Official,
			Private:       contest.Private,
			ContestStart:  openapiTypes.Date{Time: contest.ContestStart},
			ContestEnd:    openapiTypes.Date{Time: contest.ContestEnd},
			LanguageCodes: contest.LanguageCodes,
			Standing:      nullable.NewNullNullable[openapi.ProfileUserContestStanding](),
		}
		if contest.Standing != nil {
			row.Standing = nullable.NewNullableWithValue(openapi.ProfileUserContestStanding{
				Score: contest.Standing.Score,
				Rank:  contest.Standing.Rank,
				IsTie: contest.Standing.IsTie,
			})
		}
		rows = append(rows, row)
	}

	return openapi.ProfileUserContestsParticipating200JSONResponse{
		Counts:        userContestCountsResponse(page.Counts),
		Contests:      rows,
		TotalSize:     page.TotalSize,
		NextPageToken: page.NextPageToken,
	}, nil
}

func (s *server) ProfileUserContestsOrganizing(
	ctx context.Context,
	request openapi.ProfileUserContestsOrganizingRequestObject,
) (openapi.ProfileUserContestsOrganizingResponseObject, error) {
	parameters, err := userContestsParameters(request.Id, request.Params.PageSize, request.Params.Page, 100)
	if err != nil {
		return nil, err
	}

	page, err := s.application.ListUserOrganizedContests(ctx, parameters)
	if err != nil {
		s.logOperationError(ctx, "list user organized contests", err)
		return nil, err
	}

	rows := make([]openapi.ProfileUserOrganizedContest, 0, len(page.Contests))
	for _, contest := range page.Contests {
		rows = append(rows, openapi.ProfileUserOrganizedContest{
			Id:              contest.ID,
			Title:           contest.Title,
			Official:        contest.Official,
			Private:         contest.Private,
			ContestStart:    openapiTypes.Date{Time: contest.ContestStart},
			ContestEnd:      openapiTypes.Date{Time: contest.ContestEnd},
			RegisteredCount: contest.RegisteredCount,
		})
	}

	return openapi.ProfileUserContestsOrganizing200JSONResponse{
		Counts:        userContestCountsResponse(page.Counts),
		Contests:      rows,
		TotalSize:     page.TotalSize,
		NextPageToken: page.NextPageToken,
	}, nil
}

func userContestsParameters(userID uuid.UUID, pageSize, page *int, maxSize int) (api.UserContestsParameters, error) {
	parsed, err := paging.Parse(pageSize, page, 20, maxSize)
	if err != nil {
		return api.UserContestsParameters{}, err
	}
	return api.UserContestsParameters{UserID: userID, Page: parsed}, nil
}

func userContestCountsResponse(counts api.UserContestCounts) openapi.ProfileUserContestCounts {
	return openapi.ProfileUserContestCounts{Participating: counts.Participating, Organizing: counts.Organizing}
}
