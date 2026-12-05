package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/leaderboard"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

type UserContestsParameters = contests.UserContestsParameters
type UserContestCounts = contests.UserContestCounts
type UserOrganizedContests = contests.UserContestPage[contests.OrganizedContest]
type UserParticipatingContests = contests.UserContestPage[UserParticipatingContest]

// UserParticipatingContest has a nil Standing when the contest leaderboard has no entry for the user.
type UserParticipatingContest struct {
	contests.ParticipatingContest
	Standing *leaderboard.Entry
}

func (a *Application) ListUserParticipatingContests(
	ctx context.Context,
	parameters UserContestsParameters,
) (*UserParticipatingContests, error) {
	if err := a.requireAdminForUser(ctx, parameters.UserID); err != nil {
		return nil, err
	}

	page, err := a.contests.ListUserParticipating(ctx, parameters)
	if err != nil {
		return nil, err
	}

	result := &UserParticipatingContests{
		Contests:      make([]UserParticipatingContest, 0, len(page.Contests)),
		Counts:        page.Counts,
		TotalSize:     page.TotalSize,
		NextPageToken: page.NextPageToken,
	}
	for _, contest := range page.Contests {
		standing, err := a.leaderboard.FetchContestEntry(ctx, leaderboard.ContestEntryRequest{
			ContestID: contest.ID,
			UserID:    parameters.UserID,
		})
		switch {
		case errx.KindOf(err) == errx.NotFound:
			standing = nil
		case err != nil:
			return nil, err
		}
		result.Contests = append(result.Contests, UserParticipatingContest{
			ParticipatingContest: contest,
			Standing:             standing,
		})
	}

	return result, nil
}

func (a *Application) ListUserOrganizedContests(
	ctx context.Context,
	parameters UserContestsParameters,
) (*UserOrganizedContests, error) {
	if err := a.requireAdminForUser(ctx, parameters.UserID); err != nil {
		return nil, err
	}

	return a.contests.ListUserOrganizing(ctx, parameters)
}

func (a *Application) requireAdminForUser(ctx context.Context, userID uuid.UUID) error {
	if err := a.roles.RequireAdmin(ctx); err != nil {
		return err
	}

	_, err := a.profile.FindProfile(ctx, userID)
	return err
}
