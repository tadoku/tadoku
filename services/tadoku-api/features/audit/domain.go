package audit

import (
	"encoding/json"
	"fmt"
	"math"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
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
	UserID   uuid.UUID
	Category Category
	PageSize int
	Page     int
}

func (p UserEventsParameters) Validate() error {
	switch p.Category {
	case CategoryAll, CategoryBans, CategoryDeletion:
	default:
		return errx.NewInvalidInputError("category must be all, bans or deletion")
	}
	if p.PageSize < 0 {
		return errx.NewInvalidInputError("page_size must not be negative")
	}
	if p.Page < 0 {
		return errx.NewInvalidInputError("page must not be negative")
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
}

// DisplayName is nil once the user's deletion has completed.
type User struct {
	ID          uuid.UUID
	DisplayName *string
}

func normalizedPageSize(pageSize int) int {
	if pageSize == 0 {
		return 20
	}
	return min(pageSize, 100)
}

func pageOffset(pageSize, page int) int32 {
	if pageSize > 0 && page > math.MaxInt32/pageSize {
		return math.MaxInt32
	}
	return int32(page * pageSize)
}

func nextPageToken(pageSize, page, total int) string {
	if int64(pageOffset(pageSize, page))+int64(pageSize) < int64(total) {
		return fmt.Sprint(page + 1)
	}
	return ""
}

type TargetEvent struct {
	ActorID     uuid.UUID
	Action      string
	Metadata    json.RawMessage
	Description *string
	CreatedAt   time.Time
}
