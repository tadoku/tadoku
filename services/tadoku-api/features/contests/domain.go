package contests

import (
	"fmt"
	"math"
	"sort"
	"strconv"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	activitiescatalog "github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestevent"
	domainlanguages "github.com/tadoku/tadoku/services/tadoku-api/domain/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

var activities = activitiescatalog.All()

var (
	ErrContestNotFound          = errx.NewNotFoundError("contest not found")
	ErrContestCreationForbidden = errx.NewForbiddenError("contest creation forbidden")
	ErrContestCreatorTooYoung   = errx.NewForbiddenError("contest creator account too young")
	ErrContestEnded             = errx.NewForbiddenError("contest has ended")
	ErrRegistrationNotFound     = errx.NewNotFoundError("contest registration not found")
	ErrRegistrationClosed       = errx.NewForbiddenError("contest registration closed")
)

type Language = domainlanguages.Language

type Activity = activitiescatalog.Activity

type RegistrationResult struct {
	Events          []contestevent.Change
	WithdrawnLogIDs []uuid.UUID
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

// NameLanguages gives a code missing from names an empty name.
func (r *Registration) NameLanguages(names map[string]string) {
	r.Languages = make([]Language, 0, len(r.LanguageCodes))
	for _, code := range r.LanguageCodes {
		r.Languages = append(r.Languages, Language{Code: code, Name: names[code]})
	}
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

// RegistrationChange is a checked registration upsert that only PrepareRegistration builds.
type RegistrationChange struct {
	contest       Contest
	userID        uuid.UUID
	languageCodes []string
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
	if !storableText(p.Title) {
		return errx.NewInvalidInputError("invalid contest Title: must be valid UTF-8 without a NUL character")
	}
	if p.Description != nil && !storableText(*p.Description) {
		return errx.NewInvalidInputError("invalid contest Description: must be valid UTF-8 without a NUL character")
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
		if id < 1 || int(id) > len(activities) || activities[id-1].ID != id {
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
	}
	return nil
}

const contestCreationYearlyLimit = 12

// storableText reports whether PostgreSQL text can hold s, which excludes NUL and invalid UTF-8.
func storableText(s string) bool {
	return utf8.ValidString(s) && strings.IndexByte(s, 0) < 0
}

func checkContestCreationYearlyLimit(createdThisYear int64) error {
	if createdThisYear >= contestCreationYearlyLimit {
		return ErrContestCreationForbidden
	}
	return nil
}

func checkContestCreatorAccountAge(accountCreatedAt, now time.Time) error {
	if accountCreatedAt.After(now.AddDate(0, -1, 0)) {
		return ErrContestCreatorTooYoung
	}
	return nil
}

type ListParameters struct {
	UserID         *uuid.UUID
	Official       bool
	IncludeDeleted bool
	Upcoming       bool
	PageSize       int
	Page           int

	startsAfter *time.Time
}

func (p ListParameters) Validate() error {
	return validatePage(p.PageSize, p.Page)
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

func (p ListParameters) offset() int32 {
	return pageOffset(p.PageSize, p.Page)
}

const yearlyRegistrationsMaxPageSize = 50

type YearlyRegistrationsParameters struct {
	UserID   uuid.UUID
	Year     int
	PageSize int
	Page     int

	includePrivate bool
}

func (p YearlyRegistrationsParameters) Validate() error {
	if err := validatePage(p.PageSize, p.Page); err != nil {
		return err
	}
	if p.Year < 1 || p.Year > 9999 {
		return errx.NewInvalidInputError("year must be between 1 and 9999")
	}
	return nil
}

func (p YearlyRegistrationsParameters) offset() int32 {
	return pageOffset(p.PageSize, p.Page)
}

const myRegistrationsMaxPageSize = 50

type MyRegistrationsParameters struct {
	PageSize int
	Page     int
}

func (p MyRegistrationsParameters) Validate() error {
	return validatePage(p.PageSize, p.Page)
}

func (p MyRegistrationsParameters) offset() int32 {
	return pageOffset(p.PageSize, p.Page)
}

func validatePage(pageSize, page int) error {
	if pageSize < 0 {
		return errx.NewInvalidInputError("page_size must not be negative")
	}
	if page < 0 {
		return errx.NewInvalidInputError("page must not be negative")
	}
	return nil
}

func pageOffset(pageSize, page int) int32 {
	if pageSize > 0 && page > math.MaxInt32/pageSize {
		return math.MaxInt32
	}
	return int32(page * pageSize)
}

func nextPageToken(pageSize, page, total int) string {
	if int64(pageOffset(pageSize, page))+int64(pageSize) < int64(total) {
		return strconv.Itoa(page + 1)
	}
	return ""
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
		if id < 1 || int(id) > len(activities) || activities[id-1].ID != id {
			message := fmt.Sprintf("stored contest activity %d is not in the catalog", id)
			return nil, errx.NewInternalError(message)
		}
		result = append(result, activities[id-1])
	}
	return result, nil
}

const (
	userContestsDefaultPageSize       = 20
	userContestsMaxPageSize           = 100
	userParticipatingContestsPageSize = 20
)

// UserContestsParameters pages one user's contests. A PageSize of 0 means 20, and the service caps larger sizes.
type UserContestsParameters struct {
	UserID   uuid.UUID
	PageSize int
	Page     int
}

func (p UserContestsParameters) offset() int32 {
	return pageOffset(p.PageSize, p.Page)
}

func (p UserContestsParameters) normalize(maximum int) (UserContestsParameters, error) {
	if err := validatePage(p.PageSize, p.Page); err != nil {
		return UserContestsParameters{}, err
	}
	if p.PageSize == 0 {
		p.PageSize = userContestsDefaultPageSize
	}
	p.PageSize = min(p.PageSize, maximum)
	return p, nil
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
