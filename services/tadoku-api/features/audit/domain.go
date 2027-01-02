package audit

import (
	"encoding/json"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

// Event's Subject is the user the event is about, or nil when it has none. It is stored as target_user_id, and
// as the metadata key of that name, which replaces any such key in Metadata.
type Event struct {
	ActorID     uuid.UUID
	Subject     *uuid.UUID
	Action      string
	Metadata    map[string]any
	Description string
	recordedAt  time.Time
}

type Category string

const (
	CategoryAll      Category = "all"
	CategoryBans     Category = "bans"
	CategoryDeletion Category = "deletion"
)

type UserEventsParameters struct {
	UserID                uuid.UUID
	Category              Category
	IncludeLogCorrections bool
	Page                  paging.Page
}

func (p UserEventsParameters) Validate() error {
	switch p.Category {
	case CategoryAll, CategoryBans, CategoryDeletion:
	default:
		return errx.NewInvalidInputError("category must be all, bans or deletion")
	}
	return nil
}

type UserEventList struct {
	Counts        CategoryCounts
	Events        []UserEvent
	TotalSize     int
	NextPageToken string
}

type CategoryCounts struct {
	All      int
	Bans     int
	Deletion int
}

type UserEvent struct {
	ID         uuid.UUID
	OccurredAt time.Time
	Action     string
	Actor      User
	Subject    *User
	Reason     *string
	Rename     *Rename
}

// Rename is the old and new display name of a rename_user event, kept until the renamed user's deletion completes.
type Rename struct {
	From string
	To   string
}

// RenameEvent records that actorID changed subject's display name. RecordCompletedDeletion erases the names it
// stores once subject's account is deleted.
func RenameEvent(actorID, subject uuid.UUID, rename Rename, reason string) Event {
	return Event{
		ActorID:     actorID,
		Subject:     &subject,
		Action:      "rename_user",
		Metadata:    map[string]any{"old_display_name": rename.From, "new_display_name": rename.To},
		Description: reason,
	}
}

// DisplayName is nil once the user's deletion has completed.
type User struct {
	ID          uuid.UUID
	DisplayName *string
}

type TargetEvent struct {
	ActorID     uuid.UUID
	Action      string
	Metadata    json.RawMessage
	Description *string
	CreatedAt   time.Time
}

// AppEvent is an audit record of an OAuth app. Reason is empty when none was given.
type AppEvent struct {
	ID         uuid.UUID
	OccurredAt time.Time
	Action     string
	Actor      User
	Reason     string
}

type ContestEventsParameters struct {
	ContestID                  uuid.UUID
	SubjectID                  *uuid.UUID
	IncludeRegistrationUpdates bool
	IncludeLogCorrections      bool
	Page                       paging.Page
}

type ContestEventList struct {
	Events        []ContestEvent
	TotalSize     int
	NextPageToken string
}

type ContestEvent struct {
	ID           uuid.UUID
	OccurredAt   time.Time
	Action       string
	Actor        User
	Subject      *User
	LogID        *uuid.UUID
	Reason       *string
	Registration *RegistrationChange
	Correction   *CorrectionChange
}

type RegistrationChange struct {
	PreviousLanguages []string `json:"previous_languages"`
	LanguageCodes     []string `json:"language_codes"`
	RemovedLogCount   int      `json:"removed_log_count"`
	RemovedScore      float64  `json:"removed_score"`
}

type CorrectionChange struct {
	PreviousScore float64  `json:"previous_score"`
	Score         float64  `json:"score"`
	ChangedFields []string `json:"changed_fields"`
}
