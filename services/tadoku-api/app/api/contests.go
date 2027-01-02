package api

import (
	"context"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type ListContestsParameters = contests.ListParameters
type ListYearlyContestRegistrationsParameters = contests.YearlyRegistrationsParameters
type ListMyContestRegistrationsParameters = contests.MyRegistrationsParameters
type ContestView = contests.ContestView
type Contest = contests.Contest
type ContestSummary = contests.ContestSummary
type CreateContestParameters = contests.CreateContestParameters
type ContestRegistration = contests.Registration
type ContestRegistrationList = contests.RegistrationList
type ContestRegistrationUpsertParameters = contests.RegistrationUpsertParameters

var ErrAccountDeletionInProgress = profile.ErrAccountDeletionInProgress
var ErrContestRegistrationNotFound = contests.ErrRegistrationNotFound

func (a *Application) CheckContestCreatePermission(ctx context.Context) error {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return err
	}
	if a.roles.IsAdminOrFalse(ctx) {
		return nil
	}

	userID, err := identity.RequireActorID(ctx)
	if err != nil {
		return err
	}

	accountCreatedAt, err := a.profile.FetchAccountCreatedAt(ctx, userID)
	if err != nil {
		return err
	}

	return a.contests.CheckCreatePermission(ctx, userID, accountCreatedAt, timex.Now(ctx))
}

func (a *Application) CreateContest(ctx context.Context, parameters CreateContestParameters) (*Contest, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}
	admin, err := a.roles.IsAdmin(ctx)
	if err != nil {
		return nil, err
	}
	if parameters.Official && !admin {
		return nil, contests.ErrContestCreationForbidden
	}

	user := identity.FromContext(ctx)
	creatorID, err := a.profile.SynchronizeUser(ctx, user, timex.Now(ctx))
	if err != nil {
		return nil, err
	}

	var result *contests.Contest
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		if err := a.profile.LockUser(ctx, creatorID); err != nil {
			return err
		}

		contest, err := a.prepareContest(ctx, parameters, creatorID, user.DisplayName, admin, timex.Now(ctx))
		if err != nil {
			return err
		}
		if err := a.languages.RequireExistingLanguages(ctx, parameters.LanguageCodeAllowList); err != nil {
			return err
		}

		result, err = a.contests.CreateContest(ctx, contest)
		if err != nil {
			return err
		}
		return a.relationships.Grant(ctx, result.CreationRelationships()...)
	})
	if err != nil {
		return nil, err
	}
	return result, nil
}

func (a *Application) prepareContest(
	ctx context.Context,
	parameters CreateContestParameters,
	creatorID uuid.UUID,
	displayName string,
	admin bool,
	at time.Time,
) (contests.NewContest, error) {
	if admin {
		creator := contests.AdminCreator{ID: creatorID, DisplayName: displayName}
		return a.contests.PrepareAdminContest(ctx, parameters, creator, at)
	}

	creator := contests.MemberCreator{ID: creatorID, DisplayName: displayName}
	pending, err := a.contests.PrepareMemberContest(ctx, parameters, creator, at)
	if err != nil {
		return contests.NewContest{}, err
	}
	accountCreatedAt, err := a.profile.FetchAccountCreatedAt(ctx, creatorID)
	if err != nil {
		return contests.NewContest{}, err
	}
	return pending.CheckAccountAge(accountCreatedAt)
}

func (a *Application) ListContests(ctx context.Context, parameters ListContestsParameters) (*contests.ContestList, error) {
	var actorID *uuid.UUID
	if id, ok := identity.ActorID(ctx); ok {
		actorID = &id
	}

	return a.contests.ListContests(ctx, parameters, actorID, a.roles.IsAdminOrFalse(ctx))
}

func (a *Application) FindContestByID(ctx context.Context, id uuid.UUID) (*contests.ContestView, error) {
	includeDeleted := a.roles.IsAdminOrFalse(ctx)
	view, err := a.contests.FindContestByID(ctx, id, includeDeleted)
	if err != nil {
		return nil, err
	}
	return a.nameContestLanguages(ctx, view)
}

func (a *Application) FindLatestOfficialContest(ctx context.Context) (*contests.ContestView, error) {
	view, err := a.contests.FindLatestOfficialContest(ctx)
	if err != nil {
		return nil, err
	}
	return a.nameContestLanguages(ctx, view)
}

// nameContestLanguages names a contest's allowed languages through the languages
// feature, which owns them, in the languages feature's order (by name, in the
// database collation).
func (a *Application) nameContestLanguages(
	ctx context.Context,
	view *contests.ContestView,
) (*contests.ContestView, error) {
	if len(view.AllowedLanguages) == 0 {
		return view, nil
	}
	allowed := make(map[string]bool, len(view.AllowedLanguages))
	for _, language := range view.AllowedLanguages {
		allowed[language.Code] = true
	}
	all, err := a.languages.ListLanguages(ctx)
	if err != nil {
		return nil, err
	}
	named := make([]contests.Language, 0, len(allowed))
	for _, language := range all {
		if allowed[language.Code] {
			named = append(named, contests.Language{Code: language.Code, Name: language.Name})
		}
	}
	view.AllowedLanguages = named
	return view, nil
}

func (a *Application) FetchContestSummary(ctx context.Context, id uuid.UUID) (*ContestSummary, error) {
	return a.contests.FetchContestSummary(ctx, id)
}

type ContestConfigurationOptions struct {
	Languages              []languages.Language
	Activities             []activities.Activity
	CanCreateOfficialRound bool
}

func (a *Application) ContestConfigurationOptions(ctx context.Context) (*ContestConfigurationOptions, error) {
	canCreateOfficialRound := a.roles.IsAdminOrFalse(ctx)

	languages, err := a.languages.ListLanguages(ctx)
	if err != nil {
		return nil, err
	}

	return &ContestConfigurationOptions{
		Languages:              languages,
		Activities:             activities.All(),
		CanCreateOfficialRound: canCreateOfficialRound,
	}, nil
}

func (a *Application) FindContestRegistration(ctx context.Context, contestID uuid.UUID) (*ContestRegistration, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}

	userID, err := identity.RequireActorID(ctx)
	if err != nil {
		return nil, err
	}

	registration, err := a.contests.FindRegistration(ctx, userID, contestID)
	if err != nil {
		return nil, err
	}

	names, err := a.languages.LanguageNames(ctx, registration.LanguageCodes)
	if err != nil {
		return nil, err
	}
	registration.NameLanguages(names)
	return registration, nil
}

func (a *Application) ListOngoingContestRegistrations(ctx context.Context) (*ContestRegistrationList, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}

	userID, err := identity.RequireActorID(ctx)
	if err != nil {
		return nil, err
	}

	registrations, err := a.contests.ListOngoingRegistrations(ctx, userID)
	if err != nil {
		return nil, err
	}

	if err := a.nameRegistrationLanguages(ctx, registrations); err != nil {
		return nil, err
	}
	return registrations, nil
}

func (a *Application) ListMyContestRegistrations(
	ctx context.Context,
	parameters ListMyContestRegistrationsParameters,
) (*ContestRegistrationList, error) {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return nil, err
	}

	userID, err := identity.RequireActorID(ctx)
	if err != nil {
		return nil, err
	}

	registrations, err := a.contests.ListMyRegistrations(ctx, userID, parameters)
	if err != nil {
		return nil, err
	}

	if err := a.nameRegistrationLanguages(ctx, registrations); err != nil {
		return nil, err
	}
	return registrations, nil
}

func (a *Application) UpsertContestRegistration(ctx context.Context, parameters ContestRegistrationUpsertParameters) error {
	if err := a.permissions.RequireAuthenticated(ctx); err != nil {
		return err
	}

	user := identity.FromContext(ctx)
	userID, err := a.profile.SynchronizeUser(ctx, user, timex.Now(ctx))
	if err != nil {
		return err
	}

	change, err := a.prepareContestRegistration(ctx, userID, parameters)
	if err != nil {
		return err
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		if err := a.profile.LockUser(ctx, userID); err != nil {
			return err
		}
		at := timex.Now(ctx)

		result, err := a.contests.UpsertRegistration(ctx, change, at)
		if err != nil {
			return err
		}
		return a.applyRegistrationWithdrawals(ctx, result, at)
	})
}

func (a *Application) prepareContestRegistration(
	ctx context.Context, userID uuid.UUID, params ContestRegistrationUpsertParameters,
) (contests.RegistrationChange, error) {
	proposal, err := a.contests.PrepareRegistration(ctx, userID, params)
	if err != nil {
		return contests.RegistrationChange{}, err
	}
	names, err := a.languages.LanguageNames(ctx, params.LanguageCodes)
	if err != nil {
		return contests.RegistrationChange{}, err
	}
	return proposal.CheckLanguages(names)
}

func (a *Application) applyRegistrationWithdrawals(
	ctx postgres.TxContext, result contests.RegistrationResult, at time.Time,
) error {
	if err := a.logs.RecomputeOfficialEligibility(ctx, result.WithdrawnLogIDs, at); err != nil {
		return err
	}
	return a.contestEvents.Append(ctx, result.Events, at)
}

func (a *Application) ListYearlyContestRegistrations(
	ctx context.Context,
	parameters ListYearlyContestRegistrationsParameters,
) (*ContestRegistrationList, error) {
	var actorID *uuid.UUID
	if id, ok := identity.ActorID(ctx); ok {
		actorID = &id
	}

	registrations, err := a.contests.ListYearlyRegistrations(ctx, parameters, actorID, a.roles.IsAdminOrFalse(ctx))
	if err != nil {
		return nil, err
	}

	if err := a.nameRegistrationLanguages(ctx, registrations); err != nil {
		return nil, err
	}
	return registrations, nil
}

func (a *Application) nameRegistrationLanguages(ctx context.Context, list *ContestRegistrationList) error {
	codes := []string{}
	for _, registration := range list.Registrations {
		codes = append(codes, registration.LanguageCodes...)
		for _, language := range registration.Contest.AllowedLanguages {
			codes = append(codes, language.Code)
		}
	}

	names, err := a.languages.LanguageNames(ctx, codes)
	if err != nil {
		return err
	}
	for i := range list.Registrations {
		list.Registrations[i].NameLanguages(names)
	}
	return nil
}
