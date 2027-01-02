package contests

import (
	"fmt"
	"slices"
	"sort"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestevent"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestwindow"
	domainlanguages "github.com/tadoku/tadoku/services/tadoku-api/domain/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

var (
	ErrContestNotFound          = errx.NewNotFoundError("contest not found")
	ErrContestCreationForbidden = errx.NewForbiddenError("contest creation forbidden")
	ErrContestCreatorTooYoung   = errx.NewForbiddenError("contest creator account too young")
	ErrContestEnded             = errx.NewForbiddenError("contest has ended")
	ErrRegistrationNotFound     = errx.NewNotFoundError("contest registration not found")
	ErrRegistrationClosed       = errx.NewForbiddenError("contest registration closed")
)

type Language = domainlanguages.Language

type Activity = activities.Activity

type RegistrationResult struct {
	Events            []contestevent.Change
	WithdrawnLogIDs   []uuid.UUID
	PreviousLanguages []string
	RemovedScore      float64
}

type RemovalResult struct {
	DeletedRegistrations int
	KeptRegistrations    int
	OwnedContests        int
}

type Contest struct {
	ID                      uuid.UUID
	ContestStart            time.Time
	ContestEnd              time.Time
	RegistrationEnd         time.Time
	Title                   string
	Description             *string
	OwnerUserID             uuid.UUID
	OwnerUserDisplayName    string
	Official                bool
	Private                 bool
	LanguageCodeAllowList   []string
	ActivityTypeIDAllowList []int32
	CreatedAt               time.Time
	UpdatedAt               time.Time
	Deleted                 bool
}

type ContestView struct {
	ID                   uuid.UUID
	ContestStart         time.Time
	ContestEnd           time.Time
	RegistrationEnd      time.Time
	Title                string
	Description          *string
	OwnerUserID          uuid.UUID
	OwnerUserDisplayName string
	Official             bool
	Private              bool
	AllowedLanguages     []Language
	AllowedActivities    []Activity
	allowedActivityIDs   []int32
	CreatedAt            time.Time
	UpdatedAt            time.Time
	Deleted              bool
}

type ContestList struct {
	Contests      []Contest
	TotalSize     int
	NextPageToken string
}

type ContestSummary struct {
	ParticipantCount int
	LanguageCount    int
	TotalScore       float32
}

type Registration struct {
	ID              uuid.UUID
	ContestID       uuid.UUID
	UserID          uuid.UUID
	UserDisplayName string
	LanguageCodes   []string
	CreatedAt       time.Time
	UpdatedAt       time.Time

	Languages []Language
	Contest   *ContestView
}

// NameLanguages names the registered languages and those the contest allows. It gives a code missing from names an
// empty name.
func (r *Registration) NameLanguages(names map[string]string) {
	r.Languages = make([]Language, 0, len(r.LanguageCodes))
	for _, code := range r.LanguageCodes {
		r.Languages = append(r.Languages, Language{Code: code, Name: names[code]})
	}
	if r.Contest != nil {
		for i := range r.Contest.AllowedLanguages {
			r.Contest.AllowedLanguages[i].Name = names[r.Contest.AllowedLanguages[i].Code]
		}
	}
}

func unnamedLanguages(codes []string) []Language {
	languages := make([]Language, 0, len(codes))
	for _, code := range codes {
		languages = append(languages, Language{Code: code})
	}
	return languages
}

func (r Registration) isEligibleForScoring(languageCode string, activityID int32) bool {
	languageAllowed := false
	for _, code := range r.LanguageCodes {
		if code == languageCode {
			languageAllowed = true
			break
		}
	}
	if !languageAllowed || r.Contest == nil {
		return false
	}

	for _, activity := range r.Contest.AllowedActivities {
		if activity.ID == activityID {
			return true
		}
	}
	return false
}

func selectRegistrationsForScoring(requested []uuid.UUID, available []Registration, languageCode string, activityID int32) ([]Registration, error) {
	byID := make(map[uuid.UUID]Registration, len(available))
	for _, registration := range available {
		byID[registration.ID] = registration
	}

	selected := make([]Registration, 0, len(requested))
	for _, id := range requested {
		registration, exists := byID[id]
		if !exists {
			return nil, errx.NewInvalidInputError("registration_id is not ongoing for the current user")
		}
		if !registration.isEligibleForScoring(languageCode, activityID) {
			return nil, errx.NewInvalidInputError("language_code or activity_id is not allowed for registration_id")
		}
		selected = append(selected, registration)
	}

	return selected, nil
}

type RegistrationList struct {
	Registrations []Registration
	TotalSize     int
	NextPageToken string
}

// RegistrationProposal has passed the contest's language restrictions.
type RegistrationProposal struct {
	change RegistrationChange
}

func (p RegistrationProposal) CheckLanguages(names map[string]string) (RegistrationChange, error) {
	for _, code := range p.change.languageCodes {
		if _, ok := names[code]; !ok {
			return RegistrationChange{}, errx.NewInvalidInputError(
				"invalid language codes: one or more languages do not exist",
			)
		}
	}
	return p.change, nil
}

type RegistrationChange struct {
	contest       Contest
	userID        uuid.UUID
	languageCodes []string
}

func (change RegistrationChange) removedLanguages(existing *Registration) []string {
	var removed []string
	for _, code := range existing.LanguageCodes {
		if !slices.Contains(change.languageCodes, code) {
			removed = append(removed, code)
		}
	}
	return removed
}

type RegistrationImpact struct {
	RemovedLogCount int
	RemovedScore    float64
	Revision        string
}

type RegistrationUpsertParameters struct {
	ContestID     uuid.UUID
	LanguageCodes []string
}

func (p RegistrationUpsertParameters) Validate() error {
	if len(p.LanguageCodes) < 1 {
		return errx.NewInvalidInputError("invalid contest registration LanguageCodes: must contain at least one language")
	}
	if len(p.LanguageCodes) > 3 {
		return errx.NewInvalidInputError("invalid contest registration LanguageCodes: must contain at most three languages")
	}
	languages := make(map[string]struct{}, len(p.LanguageCodes))
	for _, code := range p.LanguageCodes {
		if _, exists := languages[code]; exists {
			return errx.NewInvalidInputError("invalid contest registration LanguageCodes: must not contain duplicates")
		}
		languages[code] = struct{}{}
	}
	return nil
}

type CreateContestParameters struct {
	ContestStart            time.Time
	ContestEnd              time.Time
	RegistrationEnd         time.Time
	Title                   string
	Description             *string
	Official                bool
	Private                 bool
	LanguageCodeAllowList   []string
	ActivityTypeIDAllowList []int32
}

type AdminCreator struct {
	ID          uuid.UUID
	DisplayName string
}

type MemberCreator struct {
	ID          uuid.UUID
	DisplayName string
}

// NewContest is a validated contest that only PrepareAdminContest or MemberContest.CheckAccountAge builds.
type NewContest struct {
	contest Contest
	member  bool
}

// MemberContest is a validated member contest that still needs CheckAccountAge.
type MemberContest struct {
	contest Contest
}

func (c MemberContest) CheckAccountAge(accountCreatedAt time.Time) (NewContest, error) {
	if err := checkContestCreatorAccountAge(accountCreatedAt, c.contest.CreatedAt); err != nil {
		return NewContest{}, err
	}
	return NewContest{contest: c.contest, member: true}, nil
}

func (p CreateContestParameters) normalize() CreateContestParameters {
	p.Title = strings.TrimSpace(p.Title)
	return p
}

func (p CreateContestParameters) validate(ownerUserID uuid.UUID, ownerUserDisplayName string, admin bool, now time.Time) error {
	if ownerUserID == uuid.Nil {
		return errx.NewInvalidInputError("invalid contest OwnerUserID: must not be nil")
	}
	if ownerUserDisplayName == "" {
		return errx.NewInvalidInputError("invalid contest OwnerUserDisplayName: must not be empty")
	}
	if p.ContestStart.IsZero() {
		return errx.NewInvalidInputError("invalid contest ContestStart: must not be zero")
	}
	if p.ContestEnd.IsZero() {
		return errx.NewInvalidInputError("invalid contest ContestEnd: must not be zero")
	}
	if p.RegistrationEnd.IsZero() {
		return errx.NewInvalidInputError("invalid contest RegistrationEnd: must not be zero")
	}
	if utf8.RuneCountInString(p.Title) <= 3 {
		return errx.NewInvalidInputError("invalid contest Title: must contain more than three characters")
	}
	if utf8.RuneCountInString(p.Title) > 255 {
		return errx.NewInvalidInputError("invalid contest Title: must be at most 255 characters")
	}
	if len(p.ActivityTypeIDAllowList) == 0 {
		return errx.NewInvalidInputError("invalid contest ActivityTypeIDAllowList: must not be empty")
	}
	if p.Official && p.Private {
		return errx.NewInvalidInputError("invalid contest Private: official contests must be public")
	}
	if p.Official && len(p.LanguageCodeAllowList) != 0 {
		return errx.NewInvalidInputError("invalid contest LanguageCodeAllowList: official contests must allow every language")
	}
	if p.ContestStart.After(p.ContestEnd) {
		return errx.NewInvalidInputError("invalid contest ContestStart: must not be after ContestEnd")
	}
	for _, id := range p.ActivityTypeIDAllowList {
		if _, ok := activities.Find(id); !ok {
			return errx.NewInvalidInputError("invalid contest ActivityTypeIDAllowList: contains an unknown activity")
		}
	}
	if !admin {
		today := time.Date(now.Year(), now.Month(), now.Day(), 0, 0, 0, 0, time.UTC)
		if p.ContestStart.Before(today) {
			return errx.NewInvalidInputError("invalid contest ContestStart: non-admin contests must not start in the past")
		}
		if p.ContestEnd.Before(today) {
			return errx.NewInvalidInputError("invalid contest ContestEnd: non-admin contests must not end in the past")
		}
		if !contestwindow.RegistrationOpen(p.RegistrationEnd, now) {
			return errx.NewInvalidInputError("Choose today or a later date for the sign-up deadline.").
				WithCode("invalid_registration_end", 0)
		}
	}
	return nil
}

const contestCreationYearlyLimit = 12

func checkContestCreationYearlyLimit(createdThisYear int64) error {
	if createdThisYear >= contestCreationYearlyLimit {
		return ErrContestCreationForbidden
	}
	return nil
}

func checkContestCreatorAccountAge(accountCreatedAt, now time.Time) error {
	if now.Before(accountCreatedAt.Add(28 * 24 * time.Hour)) {
		return ErrContestCreatorTooYoung
	}
	return nil
}

type ListParameters struct {
	UserID         *uuid.UUID
	Official       bool
	IncludeDeleted bool
	Upcoming       bool
	Page           paging.Page

	startsAfter *time.Time
}

type listVisibility interface {
	isListVisibility()
}

type publicContests struct{}

func (publicContests) isListVisibility() {}

type publicAndOwnContests struct {
	ownerID uuid.UUID
}

func (publicAndOwnContests) isListVisibility() {}

type allContests struct{}

func (allContests) isListVisibility() {}

func newListVisibility(actorID *uuid.UUID, actorIsAdmin bool) listVisibility {
	switch {
	case actorIsAdmin:
		return allContests{}
	case actorID != nil:
		return publicAndOwnContests{ownerID: *actorID}
	default:
		return publicContests{}
	}
}

type YearlyRegistrationsParameters struct {
	UserID uuid.UUID
	Year   int
	Page   paging.Page

	includePrivate bool
}

func (p YearlyRegistrationsParameters) Validate() error {
	if p.Year < 1 || p.Year > 9999 {
		return errx.NewInvalidInputError("year must be between 1 and 9999")
	}
	return nil
}

type MyRegistrationsParameters struct {
	Page paging.Page
}

type findParameters struct {
	ID uuid.UUID

	includeDeleted bool
}

func hydrateActivities(ids []int32) ([]Activity, error) {
	result, err := hydrateActivitiesInOrder(ids)
	if err != nil {
		return nil, err
	}
	sort.Slice(result, func(i, j int) bool { return result[i].Name < result[j].Name })
	return result, nil
}

func hydrateActivitiesInOrder(ids []int32) ([]Activity, error) {
	result := make([]Activity, 0, len(ids))
	for _, id := range ids {
		activity, ok := activities.Find(id)
		if !ok {
			message := fmt.Sprintf("stored contest activity %d is not in the catalog", id)
			return nil, errx.NewInternalError(message)
		}
		result = append(result, activity)
	}
	return result, nil
}

type UserContestsParameters struct {
	UserID uuid.UUID
	Page   paging.Page
}

type UserContestCounts struct {
	Participating int
	Organizing    int
}

type UserContestPage[T any] struct {
	Contests      []T
	Counts        UserContestCounts
	TotalSize     int
	NextPageToken string
}

type ParticipatingContest struct {
	ID            uuid.UUID
	Title         string
	Official      bool
	Private       bool
	ContestStart  time.Time
	ContestEnd    time.Time
	LanguageCodes []string
}

type OrganizedContest struct {
	ID              uuid.UUID
	Title           string
	Official        bool
	Private         bool
	ContestStart    time.Time
	ContestEnd      time.Time
	RegisteredCount int
}

type ParticipantListParameters struct {
	ContestID uuid.UUID
	UserID    *uuid.UUID
	Query     string
	Page      paging.Page
}

type Participant struct {
	UserID        uuid.UUID
	DisplayName   string
	LanguageCodes []string
	Rank          int
	Score         float64
	LogCount      int
}

type ParticipantList struct {
	RegistrationChangesOpen bool
	Participants            []Participant
	TotalSize               int
	NextPageToken           string
}
