package api

import (
	"context"
	"errors"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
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

	return a.contests.CheckCreatePermission(ctx, userID, accountCreatedAt)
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

	creator := identity.FromContext(ctx)
	now := timex.Now(ctx)
	creatorID, err := a.profile.SynchronizeUser(ctx, creator, now)
	if err != nil {
		return nil, err
	}

	parameters = parameters.Normalize()
	if err := a.contests.ValidateContestCreation(parameters, creatorID, creator.DisplayName, admin, now); err != nil {
		return nil, err
	}
	if !admin {
		accountCreatedAt, err := a.profile.FetchAccountCreatedAt(ctx, creatorID)
		if err != nil {
			return nil, err
		}
		if err := a.contests.CheckCreatePermission(ctx, creatorID, accountCreatedAt); err != nil {
			return nil, err
		}
	}
	if err := a.languages.RequireExistingLanguages(ctx, parameters.LanguageCodeAllowList); err != nil {
		return nil, err
	}
	contest := contests.Contest{
		ID:                      uuidx.New(ctx),
		ContestStart:            parameters.ContestStart,
		ContestEnd:              parameters.ContestEnd,
		RegistrationEnd:         parameters.RegistrationEnd,
		Title:                   parameters.Title,
		Description:             parameters.Description,
		OwnerUserID:             creatorID,
		Official:                parameters.Official,
		Private:                 parameters.Private,
		LanguageCodeAllowList:   parameters.LanguageCodeAllowList,
		ActivityTypeIDAllowList: parameters.ActivityTypeIDAllowList,
		CreatedAt:               now,
		UpdatedAt:               now,
	}

	var result *contests.Contest
	err = postgres.RunInTransaction(ctx, a.db, func(ctx context.Context) error {
		if err := a.profile.LockUser(ctx, creatorID); err != nil {
			return err
		}
		if !admin {
			if err := a.contests.CheckYearlyCreationLimit(ctx, creatorID, now.Year()); err != nil {
				return err
			}
		}
		var createErr error
		result, createErr = a.contests.CreateContest(ctx, contest)
		return createErr
	})
	if err != nil {
		return nil, err
	}
	return result, nil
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
	return a.contests.FindContestByID(ctx, id, includeDeleted)
}

func (a *Application) FindLatestOfficialContest(ctx context.Context) (*contests.ContestView, error) {
	return a.contests.FindLatestOfficialContest(ctx)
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

	contest, err := a.contests.ValidateRegistrationUpsert(ctx, parameters)
	if err != nil {
		return err
	}
	if err := a.languages.RequireExistingLanguages(ctx, parameters.LanguageCodes); err != nil {
		return err
	}

	return postgres.RunInTransaction(ctx, a.db, func(ctx context.Context) error {
		if err := a.profile.LockUser(ctx, userID); err != nil {
			return err
		}
		now := timex.Now(ctx)

		registrationID := uuidx.New(ctx)
		existing, err := a.contests.FindRegistration(ctx, userID, parameters.ContestID)
		if errors.Is(err, contests.ErrRegistrationNotFound) {
			existing = nil
		} else if err != nil {
			return err
		}

		if existing != nil {
			registrationID = existing.ID
		}

		registration := contests.Registration{
			ID:            registrationID,
			ContestID:     parameters.ContestID,
			UserID:        userID,
			LanguageCodes: parameters.LanguageCodes,
			CreatedAt:     now,
			UpdatedAt:     now,
		}

		result, err := a.contests.ApplyRegistration(ctx, registration, existing, *contest)
		if err != nil {
			return err
		}
		if err := a.logs.RecomputeOfficialEligibility(ctx, result.WithdrawnLogIDs, now); err != nil {
			return err
		}
		return a.contestEvents.Append(ctx, result.Events, now)
	})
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
