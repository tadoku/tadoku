package contests

import (
	"context"
	"errors"
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestevent"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestwindow"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

type Service struct {
	contests *ContestsRepository
}

func NewService(repository *ContestsRepository) *Service {
	return &Service{
		contests: repository,
	}
}

func (s *Service) FetchContestSummary(ctx context.Context, contestID uuid.UUID) (*ContestSummary, error) {
	return s.contests.FetchContestSummary(ctx, contestID)
}

func (s *Service) FindRegistration(ctx context.Context, userID, contestID uuid.UUID) (*Registration, error) {
	return s.contests.FindRegistrationForUser(ctx, userID, contestID)
}

func (s *Service) FindRegistrationWithContest(ctx context.Context, userID, contestID uuid.UUID) (*Registration, error) {
	registration, err := s.contests.FindRegistrationWithContestForUser(ctx, userID, contestID)
	if err != nil {
		return nil, err
	}
	if err := registration.Contest.hydrateAllowedActivities(); err != nil {
		return nil, err
	}
	return registration, nil
}

func (s *Service) ListOngoingRegistrations(ctx context.Context, userID uuid.UUID) (*RegistrationList, error) {
	registrations, err := s.listOngoingRegistrations(ctx, userID, timex.Now(ctx))
	if err != nil {
		return nil, err
	}

	registrations = slices.DeleteFunc(registrations, func(r Registration) bool {
		return r.Contest.Deleted
	})
	return hydrateRegistrations(registrations)
}

// listOngoingRegistrations includes deleted contests so scoring can return 404 for a previously selected registration.
func (s *Service) listOngoingRegistrations(
	ctx context.Context,
	userID uuid.UUID,
	now time.Time,
) ([]Registration, error) {
	return s.contests.ListOngoingRegistrations(
		ctx,
		userID,
		contestwindow.LatestStartedContestStart(now),
		contestwindow.EarliestUnfinishedContestEnd(now),
	)
}

func (s *Service) SelectRegistrationsForScoring(
	ctx context.Context,
	userID uuid.UUID,
	now time.Time,
	requested []uuid.UUID,
	languageCode string,
	activityID int32,
) ([]logscore.Target, error) {
	registrations, err := s.listOngoingRegistrations(ctx, userID, now)
	if err != nil {
		return nil, err
	}
	if err := hydrateRegistrationActivities(registrations); err != nil {
		return nil, err
	}

	selected, err := selectRegistrationsForScoring(requested, registrations, languageCode, activityID)
	if err != nil {
		return nil, err
	}
	targets := make([]logscore.Target, 0, len(selected))
	for _, registration := range selected {
		targets = append(targets, logscore.Target{
			RegistrationID: registration.ID,
			ContestID:      registration.ContestID,
			ContestStart:   registration.Contest.ContestStart,
			Official:       registration.Contest.Official,
		})
	}
	return targets, nil
}

func (s *Service) ListYearlyRegistrations(
	ctx context.Context,
	parameters YearlyRegistrationsParameters,
	actorID *uuid.UUID,
	actorIsAdmin bool,
) (*RegistrationList, error) {
	if err := parameters.Validate(); err != nil {
		return nil, err
	}

	parameters.includePrivate = actorIsAdmin || (actorID != nil && *actorID == parameters.UserID)

	registrations, total, err := s.contests.ListYearlyRegistrations(ctx, parameters)
	if err != nil {
		return nil, err
	}

	result, err := hydrateRegistrations(registrations)
	if err != nil {
		return nil, err
	}
	result.TotalSize = total
	result.NextPageToken = parameters.Page.NextToken(total)

	return result, nil
}

// ListMyRegistrations lists every registration of userID, including private contests, so callers must pass
// the authenticated actor's own ID.
func (s *Service) ListMyRegistrations(
	ctx context.Context,
	userID uuid.UUID,
	parameters MyRegistrationsParameters,
) (*RegistrationList, error) {
	registrations, total, err := s.contests.ListMyRegistrations(ctx, userID, parameters)
	if err != nil {
		return nil, err
	}

	result, err := hydrateRegistrations(registrations)
	if err != nil {
		return nil, err
	}
	result.TotalSize = total
	result.NextPageToken = parameters.Page.NextToken(total)

	return result, nil
}

func hydrateRegistrations(registrations []Registration) (*RegistrationList, error) {
	if err := hydrateRegistrationActivities(registrations); err != nil {
		return nil, err
	}

	return &RegistrationList{
		Registrations: registrations,
		TotalSize:     len(registrations),
		NextPageToken: "",
	}, nil
}

func hydrateRegistrationActivities(registrations []Registration) error {
	for i := range registrations {
		if err := registrations[i].Contest.hydrateAllowedActivities(); err != nil {
			return err
		}
	}
	return nil
}

func (c *ContestView) hydrateAllowedActivities() error {
	activities, err := hydrateActivitiesInOrder(c.allowedActivityIDs)
	if err != nil {
		return err
	}
	c.AllowedActivities = activities
	return nil
}

// PrepareRegistration loads the contest and checks the language codes against its allow-list.
func (s *Service) PrepareRegistration(
	ctx context.Context,
	userID uuid.UUID,
	parameters RegistrationUpsertParameters,
) (RegistrationProposal, error) {
	contest, err := s.contests.FindContestByID(ctx, findParameters{ID: parameters.ContestID})
	if err != nil {
		return RegistrationProposal{}, err
	}

	if err := parameters.Validate(); err != nil {
		return RegistrationProposal{}, err
	}

	if len(contest.LanguageCodeAllowList) > 0 {
		for _, code := range parameters.LanguageCodes {
			if !slices.Contains(contest.LanguageCodeAllowList, code) {
				return RegistrationProposal{}, errx.NewInvalidInputError(
					"invalid contest registration LanguageCodes: contains a language not allowed by the contest",
				)
			}
		}
	}

	change := RegistrationChange{
		contest:       *contest,
		userID:        userID,
		languageCodes: slices.Clone(parameters.LanguageCodes),
	}
	return RegistrationProposal{change: change}, nil
}

func (s *Service) PreviewRegistration(ctx context.Context, change RegistrationChange) (RegistrationImpact, error) {
	_, impact, err := s.registrationPreview(ctx, change)
	return impact, err
}

func (s *Service) registrationPreview(
	ctx context.Context, change RegistrationChange,
) (*Registration, RegistrationImpact, error) {
	existing, err := s.FindRegistration(ctx, change.userID, change.contest.ID)
	if err != nil {
		return nil, RegistrationImpact{}, err
	}
	removed := change.removedLanguages(existing)
	impact, err := s.contests.PreviewRegistrationWithdrawals(ctx, existing, change.languageCodes, removed)
	return existing, impact, err
}

// UpdateRegistration requires the participant lock and returns nil for an unchanged registration.
func (s *Service) UpdateRegistration(
	ctx context.Context, change RegistrationChange, revision string, at time.Time,
) (*RegistrationResult, error) {
	existing, impact, err := s.registrationPreview(ctx, change)
	if err != nil {
		return nil, err
	}
	if !contestwindow.Unfinished(change.contest.ContestEnd, at) {
		return nil, ErrContestEnded
	}
	if impact.Revision != revision {
		return nil, errx.NewConflictError("registration preview changed")
	}
	if slices.Equal(existing.LanguageCodes, change.languageCodes) {
		return nil, nil
	}

	result, err := s.saveRegistration(ctx, change, existing, at)
	if err != nil {
		return nil, err
	}
	result.PreviousLanguages = existing.LanguageCodes
	result.RemovedScore = impact.RemovedScore
	return &result, nil
}

// UpsertRegistration requires the user's lock in the caller's transaction. It judges the contest windows at at.
func (s *Service) UpsertRegistration(ctx context.Context, change RegistrationChange, at time.Time) (RegistrationResult, error) {
	contest := change.contest
	existing, err := s.contests.FindRegistrationForUser(ctx, change.userID, contest.ID)
	if errors.Is(err, ErrRegistrationNotFound) {
		existing = nil
	} else if err != nil {
		return RegistrationResult{}, err
	}

	if !contestwindow.Unfinished(contest.ContestEnd, at) {
		return RegistrationResult{}, ErrContestEnded
	}
	if existing == nil && !contestwindow.RegistrationOpen(contest.RegistrationEnd, at) {
		return RegistrationResult{}, ErrRegistrationClosed
	}
	return s.saveRegistration(ctx, change, existing, at)
}

func (s *Service) saveRegistration(
	ctx context.Context, change RegistrationChange, existing *Registration, at time.Time,
) (RegistrationResult, error) {
	contest := change.contest
	result := RegistrationResult{}
	var removedLanguages []string
	var registrationID uuid.UUID
	if existing != nil {
		registrationID = existing.ID
		removedLanguages = change.removedLanguages(existing)
	} else {
		registrationID = uuidx.New(ctx)
	}

	if len(removedLanguages) > 0 {
		removedIDs, err := s.contests.DetachContestLogsForLanguages(ctx, change.userID, contest.ID, removedLanguages)
		if err != nil {
			return RegistrationResult{}, err
		}
		result.WithdrawnLogIDs = removedIDs
		for _, id := range removedIDs {
			result.Events = append(result.Events, contestevent.Change{
				ContestID: contest.ID,
				LogID:     id,
				Type:      contestevent.Withdrawn,
			})
		}
	}

	registration := Registration{
		ID:            registrationID,
		ContestID:     contest.ID,
		UserID:        change.userID,
		LanguageCodes: change.languageCodes,
		CreatedAt:     at,
		UpdatedAt:     at,
	}
	if err := s.contests.UpsertRegistration(ctx, registration); err != nil {
		return RegistrationResult{}, err
	}
	return result, nil
}

func (s *Service) PrepareAdminContest(
	ctx context.Context,
	parameters CreateContestParameters,
	creator AdminCreator,
	at time.Time,
) (NewContest, error) {
	contest, err := prepareContest(ctx, parameters, creator.ID, creator.DisplayName, true, at)
	if err != nil {
		return NewContest{}, err
	}
	return NewContest{contest: contest}, nil
}

func (s *Service) PrepareMemberContest(
	ctx context.Context,
	parameters CreateContestParameters,
	creator MemberCreator,
	at time.Time,
) (MemberContest, error) {
	contest, err := prepareContest(ctx, parameters, creator.ID, creator.DisplayName, false, at)
	if err != nil {
		return MemberContest{}, err
	}
	return MemberContest{contest: contest}, nil
}

func prepareContest(
	ctx context.Context,
	parameters CreateContestParameters,
	ownerID uuid.UUID,
	ownerDisplayName string,
	admin bool,
	at time.Time,
) (Contest, error) {
	parameters = parameters.normalize()
	if err := parameters.validate(ownerID, ownerDisplayName, admin, at); err != nil {
		return Contest{}, err
	}

	return Contest{
		ID:                      uuidx.New(ctx),
		ContestStart:            parameters.ContestStart,
		ContestEnd:              parameters.ContestEnd,
		RegistrationEnd:         parameters.RegistrationEnd,
		Title:                   parameters.Title,
		Description:             parameters.Description,
		OwnerUserID:             ownerID,
		Official:                parameters.Official,
		Private:                 parameters.Private,
		LanguageCodeAllowList:   parameters.LanguageCodeAllowList,
		ActivityTypeIDAllowList: parameters.ActivityTypeIDAllowList,
		CreatedAt:               at,
		UpdatedAt:               at,
	}, nil
}

// CreateContest requires the creator's user lock in the caller's transaction. It enforces the yearly limit for
// members before inserting.
func (s *Service) CreateContest(ctx context.Context, contest NewContest) (*Contest, error) {
	stored := contest.contest
	if contest.member {
		if err := s.checkYearlyCreationLimit(ctx, stored.OwnerUserID, stored.CreatedAt.Year()); err != nil {
			return nil, err
		}
	}

	if err := s.contests.CreateContest(ctx, stored); err != nil {
		return nil, err
	}
	return s.contests.FindContestByID(ctx, findParameters{ID: stored.ID})
}

func (s *Service) CheckCreatePermission(ctx context.Context, userID uuid.UUID, accountCreatedAt, at time.Time) error {
	if err := checkContestCreatorAccountAge(accountCreatedAt, at); err != nil {
		return err
	}

	return s.checkYearlyCreationLimit(ctx, userID, at.Year())
}

func (s *Service) checkYearlyCreationLimit(ctx context.Context, userID uuid.UUID, year int) error {
	count, err := s.contests.CountContestsCreatedByUserForYear(ctx, userID, int32(year))
	if err != nil {
		return err
	}
	return checkContestCreationYearlyLimit(count)
}

func (s *Service) ListContests(
	ctx context.Context,
	parameters ListParameters,
	actorID *uuid.UUID,
	actorIsAdmin bool,
) (*ContestList, error) {
	parameters.IncludeDeleted = parameters.IncludeDeleted && actorIsAdmin
	if parameters.Upcoming {
		latestStarted := contestwindow.LatestStartedContestStart(timex.Now(ctx))
		parameters.startsAfter = &latestStarted
	}

	items, total, err := s.contests.ListContests(ctx, parameters, newListVisibility(actorID, actorIsAdmin))
	if err != nil {
		return nil, err
	}

	return &ContestList{
		Contests:      items,
		TotalSize:     total,
		NextPageToken: parameters.Page.NextToken(total),
	}, nil
}

// FindContestByID returns the contest with the codes of its allowed languages; the
// languages feature names them.
func (s *Service) FindContestByID(ctx context.Context, id uuid.UUID, includeDeleted bool) (*ContestView, error) {
	item, err := s.contests.FindContestByID(ctx, findParameters{ID: id, includeDeleted: includeDeleted})
	if err != nil {
		return nil, err
	}
	return hydrateContest(item)
}

// ContestEnd returns the last day of a contest that is not deleted and whose organizer exists, or
// ErrContestNotFound.
func (s *Service) ContestEnd(ctx context.Context, id uuid.UUID) (time.Time, error) {
	item, err := s.contests.FindContestByID(ctx, findParameters{ID: id})
	if err != nil {
		return time.Time{}, err
	}
	return item.ContestEnd, nil
}

// FindLatestOfficialContest returns the contest with the codes of its allowed
// languages; the languages feature names them.
func (s *Service) FindLatestOfficialContest(ctx context.Context) (*ContestView, error) {
	item, err := s.contests.FindLatestOfficialContest(ctx)
	if err != nil {
		return nil, err
	}
	return hydrateContest(item)
}

func hydrateContest(item *Contest) (*ContestView, error) {
	activities, err := hydrateActivities(item.ActivityTypeIDAllowList)
	if err != nil {
		return nil, err
	}
	return &ContestView{
		ID:                   item.ID,
		ContestStart:         item.ContestStart,
		ContestEnd:           item.ContestEnd,
		RegistrationEnd:      item.RegistrationEnd,
		Title:                item.Title,
		Description:          item.Description,
		OwnerUserID:          item.OwnerUserID,
		OwnerUserDisplayName: item.OwnerUserDisplayName,
		Official:             item.Official,
		Private:              item.Private,
		AllowedLanguages:     unnamedLanguages(item.LanguageCodeAllowList),
		AllowedActivities:    activities,
		CreatedAt:            item.CreatedAt,
		UpdatedAt:            item.UpdatedAt,
		Deleted:              item.Deleted,
	}, nil
}

func (s *Service) RequireExistingContest(ctx context.Context, id uuid.UUID) error {
	_, err := s.contests.FindContestByID(ctx, findParameters{ID: id})
	return err
}

func (s *Service) RequireModerationParticipant(ctx context.Context, contestID, userID uuid.UUID) error {
	if err := s.RequireExistingContest(ctx, contestID); err != nil {
		return err
	}
	_, err := s.FindRegistration(ctx, userID, contestID)
	return err
}

// ListUserParticipating includes private contests, so callers must require an administrator.
func (s *Service) ListUserParticipating(
	ctx context.Context,
	parameters UserContestsParameters,
) (*UserContestPage[ParticipatingContest], error) {
	page, err := s.contests.ListUserParticipating(ctx, parameters)
	if err != nil {
		return nil, err
	}
	page.NextPageToken = parameters.Page.NextToken(page.TotalSize)
	return page, nil
}

// ListUserOrganizing includes private contests, so callers must require an administrator.
func (s *Service) ListUserOrganizing(
	ctx context.Context,
	parameters UserContestsParameters,
) (*UserContestPage[OrganizedContest], error) {
	page, err := s.contests.ListUserOrganizing(ctx, parameters)
	if err != nil {
		return nil, err
	}
	page.NextPageToken = parameters.Page.NextToken(page.TotalSize)
	return page, nil
}

func (s *Service) ListModerationParticipants(
	ctx context.Context,
	params ParticipantListParameters,
) (*ParticipantList, error) {
	if utf8.RuneCountInString(params.Query) > 255 {
		return nil, errx.NewInvalidInputError("query must be at most 255 characters")
	}
	params.Query = strings.TrimSpace(params.Query)
	participants, total, end, err := s.contests.ListModerationParticipants(ctx, params)
	if err != nil {
		return nil, err
	}
	return &ParticipantList{
		RegistrationChangesOpen: contestwindow.Unfinished(end, timex.Now(ctx)),
		Participants:            participants,
		TotalSize:               total,
		NextPageToken:           params.Page.NextToken(total),
	}, nil
}
