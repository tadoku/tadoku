package audit

import (
	"time"

	"github.com/google/uuid"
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
