package api

import (
	"context"

	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

type ContestList = contests.ContestList

func (a *Application) AdmitContestModeration(ctx context.Context) error {
	return a.admitFlaggedAdmin(ctx, featureflags.ContestModeration)
}

func (a *Application) ModerationContestList(
	ctx context.Context,
	official bool,
	page paging.Page,
) (*ContestList, error) {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return nil, err
	}

	return a.contests.ListContests(ctx, contests.ListParameters{Official: official, Page: page}, nil, true)
}

type ParticipantListParameters = contests.ParticipantListParameters
type ParticipantList = contests.ParticipantList

func (a *Application) ModerationParticipantList(
	ctx context.Context,
	params ParticipantListParameters,
) (*ParticipantList, error) {
	if err := a.AdmitContestModeration(ctx); err != nil {
		return nil, err
	}
	return a.contests.ListModerationParticipants(ctx, params)
}
