package logs

import (
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"math"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contestevent"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

type ConfigurationOptions struct {
	UserLanguageCodes    []string
	ScoringEngineEnabled bool
}

type TagSuggestion struct {
	Tag   string
	Count int
}

type ActivityScore struct {
	Date    time.Time
	Score   float32
	Updates int
}

type YearlyActivity struct {
	Scores       []ActivityScore
	TotalUpdates int
}

type Score struct {
	LanguageCode string
	LanguageName string
	Score        float32
}

type YearlyScores struct {
	Scores       []Score
	OverallScore float32
}

type ActivitySplitScore struct {
	ActivityID   int
	ActivityName string
	Score        float32
}

type ContestActivity struct {
	Date         time.Time
	LanguageCode string
	Score        float32
}

type ContestProfileSummary struct {
	Score      float32
	LogCount   int
	ActiveDays int
	BestDay    *DayScore
	Days       []ContestDayScore
	Languages  []Score
	Activities []ActivitySplitScore
	Tags       []TagScore
}

type DayScore struct {
	Date  time.Time
	Score float32
}

type ContestDayScore struct {
	Date       time.Time
	ActivityID int
	Score      float32
	logCount   int
}

type TagScore struct {
	Tag      string
	Score    float32
	LogCount int
}

var (
	ErrLogNotFound          = errx.NewNotFoundError("log not found")
	ErrLogFrozen            = errx.NewConflictError("log is frozen")
	ErrIdempotencyKeyReused = errx.NewConflictError("idempotency key reused for a different request")
)

// Idempotency identifies one create request, so a repeat of it returns the log it already made: the key its client
// chose, and a fingerprint of everything else it asked for.
type Idempotency struct {
	key         uuid.UUID
	fingerprint []byte
}

// NewIdempotency fingerprints request, the create request that key came with. Two requests share a fingerprint
// when their JSON objects hold the same members, in any order.
func NewIdempotency(key uuid.UUID, request any) (Idempotency, error) {
	encoded, err := json.Marshal(request)
	if err != nil {
		return Idempotency{}, fmt.Errorf("fingerprint log create request: %w", err)
	}
	var members map[string]json.RawMessage
	if err := json.Unmarshal(encoded, &members); err != nil {
		return Idempotency{}, fmt.Errorf("fingerprint log create request: %w", err)
	}
	if encoded, err = json.Marshal(members); err != nil {
		return Idempotency{}, fmt.Errorf("fingerprint log create request: %w", err)
	}

	fingerprint := sha256.Sum256(encoded)
	return Idempotency{key: key, fingerprint: fingerprint[:]}, nil
}

// createdLog is a live log and the fingerprint of the create request that made it.
type createdLog struct {
	CreatedAt   time.Time
	ID          uuid.UUID
	Fingerprint []byte
}

const descriptionMaxLength = 255

func validateDescription(description *string) error {
	if description == nil {
		return nil
	}
	if utf8.RuneCountInString(*description) > descriptionMaxLength {
		return errx.NewInvalidInputError("description must be at most 255 characters")
	}
	if !validText(*description) {
		return errx.NewInvalidInputError("description must be valid UTF-8 without a NUL character")
	}
	return nil
}

func validateDistinctRegistrations(registrationIDs []uuid.UUID) error {
	seen := make(map[uuid.UUID]struct{}, len(registrationIDs))
	for _, id := range registrationIDs {
		if _, exists := seen[id]; exists {
			return errx.NewInvalidInputError("registration_ids must not contain duplicates")
		}
		seen[id] = struct{}{}
	}
	return nil
}

func validateYear(year int) error {
	if year < 1 || year > 9999 {
		return errx.NewInvalidInputError("year must be between 1 and 9999")
	}
	return nil
}

type lockedLog struct {
	UserID uuid.UUID
	Frozen bool
}

type logMutation struct {
	ID                          uuid.UUID
	UserID                      uuid.UUID
	LanguageCode                string
	ActivityID                  int32
	Description                 *string
	Tags                        []string
	Tracking                    logscore.Tracking
	ContestTrackings            []logscore.ContestTracking
	EligibleOfficialLeaderboard bool
	Idempotency                 *Idempotency
	AppID                       *uuid.UUID
	Now                         time.Time
}

type Log struct {
	ID              uuid.UUID
	UserID          uuid.UUID
	UserDisplayName *string
	Description     *string
	LanguageCode    string
	LanguageName    string
	Activity        activities.Activity
	UnitName        string
	Tags            []string
	CreatedAt       time.Time
	Deleted         bool
	// Registrations is nil when the viewer may not see them and empty when the log has no attached registrations.
	Registrations []RegistrationReference
	Tracking      logscore.Tracking
}

type attachedContest struct {
	ID  uuid.UUID
	End time.Time
}

type RegistrationReference struct {
	RegistrationID       uuid.UUID
	ContestID            uuid.UUID
	ContestEnd           time.Time
	Title                string
	OwnerUserDisplayName string
	Official             bool
	Score                float32
}

type Viewer interface {
	isViewer()
}

type GuestViewer struct{}

func (GuestViewer) isViewer() {}

type UserViewer struct {
	UserID uuid.UUID
}

func (UserViewer) isViewer() {}

type AdminViewer struct{}

func (AdminViewer) isViewer() {}

// OwnerViewer is a user acting through an OAuth app: it sees its own active logs and none of anyone else's.
type OwnerViewer struct {
	UserID uuid.UUID
}

func (OwnerViewer) isViewer() {}

func mayViewDeleted(viewer Viewer) bool {
	_, isAdmin := viewer.(AdminViewer)
	return isAdmin
}

func mayViewRegistrations(viewer Viewer, ownerID uuid.UUID) bool {
	switch viewer := viewer.(type) {
	case AdminViewer:
		return true
	case UserViewer:
		return viewer.UserID == ownerID
	case OwnerViewer:
		return viewer.UserID == ownerID
	default:
		return false
	}
}

type UserLogsParameters struct {
	UserID         uuid.UUID
	CreatedOn      *time.Time
	IncludeDeleted bool
	Page           paging.Page
}

type ContestLogsParameters struct {
	ContestID      uuid.UUID
	UserID         *uuid.UUID
	Filters        Filters
	IncludeDeleted bool
	Page           paging.Page
}

// Filters selects logs matching any of the values of each non-empty field, and
// every non-empty field.
type Filters struct {
	LanguageCodes []string
	ActivityIDs   []int
	Tags          []string
}

const (
	maxLanguageFilterValues = 10
	maxActivityFilterValues = 10
	maxTagFilterValues      = 20
	maxLanguageCodeLength   = 10
	maxTagLength            = 50
)

func (f Filters) Validate() error {
	if len(f.LanguageCodes) > maxLanguageFilterValues {
		return errx.NewInvalidInputError("language must have at most 10 values")
	}
	for _, code := range f.LanguageCodes {
		length := utf8.RuneCountInString(code)
		if length < 1 || length > maxLanguageCodeLength {
			return errx.NewInvalidInputError("language must be 1 to 10 characters")
		}
		if !validText(code) {
			return errx.NewInvalidInputError("language must be valid UTF-8 without a NUL character")
		}
	}

	if len(f.ActivityIDs) > maxActivityFilterValues {
		return errx.NewInvalidInputError("activity must have at most 10 values")
	}
	for _, id := range f.ActivityIDs {
		if id < 1 || id > math.MaxInt16 {
			return errx.NewInvalidInputError("activity must be between 1 and 32767")
		}
	}

	if len(f.Tags) > maxTagFilterValues {
		return errx.NewInvalidInputError("tag must have at most 20 values")
	}
	for _, tag := range f.Tags {
		length := utf8.RuneCountInString(tag)
		if length < 1 || length > maxTagLength {
			return errx.NewInvalidInputError("tag must be 1 to 50 characters")
		}
		if !validText(tag) {
			return errx.NewInvalidInputError("tag must be valid UTF-8 without a NUL character")
		}
	}
	return nil
}

func validText(value string) bool {
	return utf8.ValidString(value) && !strings.ContainsRune(value, 0)
}

type queryFilters struct {
	languageCodes []string
	activityIDs   []int16
	tags          []string
}

// query must follow a successful Validate. An empty field becomes nil, which
// the queries read as no filter.
func (f Filters) query() queryFilters {
	result := queryFilters{}
	if len(f.LanguageCodes) > 0 {
		result.languageCodes = f.LanguageCodes
	}
	if len(f.Tags) > 0 {
		result.tags = f.Tags
	}
	for _, id := range f.ActivityIDs {
		result.activityIDs = append(result.activityIDs, int16(id))
	}
	return result
}

type LogList struct {
	Logs          []Log
	TotalSize     int
	NextPageToken string
}

func unitName(activityID int32, key, languageCode string) string {
	unit, err := activities.ResolveUnit(activityID, key, languageCode)
	if err != nil {
		return ""
	}
	return unit.Name
}

func hydrateLogActivity(log *Log) error {
	activity, err := findActivity(log.Activity.ID)
	if err != nil {
		return err
	}

	log.Activity = activity
	return nil
}

func findActivity(id int32) (activities.Activity, error) {
	if activity, ok := activities.Find(id); ok {
		return activity, nil
	}
	message := fmt.Sprintf("stored log activity %d is not in the catalog", id)
	return activities.Activity{}, errx.NewInternalError(message)
}

type CreateResult struct {
	ID     uuid.UUID
	Events []contestevent.Change
}

type MutationResult struct {
	Events []contestevent.Change
}

type RemovalResult struct {
	Events      []contestevent.Change
	DeletedLogs int
	KeptLogs    int
}

type ExportedLog struct {
	ID              uuid.UUID
	CreatedAt       time.Time
	LanguageCode    string
	LanguageName    string
	Activity        activities.Activity
	Amount          *ExportedAmount
	DurationSeconds *int32
	Score           float32
	Tags            []string
	Description     *string
}

type ExportedAmount struct {
	Value    float32
	UnitName string
}

type exportCursor struct {
	createdAt time.Time
	id        uuid.UUID
}
