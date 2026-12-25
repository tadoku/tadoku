package logscore

import (
	"slices"
	"time"

	"github.com/google/uuid"
)

type Input struct {
	UnitKey         *string
	ActivityID      int32
	LanguageCode    string
	Amount          *float32
	DurationSeconds *int32
	Tags            []string
}

type Target struct {
	RegistrationID uuid.UUID
	ContestID      uuid.UUID
	ContestStart   time.Time
	Official       bool
}

type Tracking struct {
	Amount          *Amount
	DurationSeconds *int32
	Score           float32
	RuleSetID       *uuid.UUID
	Rules           []AppliedRule
	Source          string
}

type Amount struct {
	UnitKey  string
	Value    float32
	Modifier float32
}

type AppliedRule struct {
	RuleID uuid.UUID
	Rate   float32
}

type ContestTracking struct {
	RegistrationID uuid.UUID
	ContestID      uuid.UUID
	Tracking       Tracking
}

type Result struct {
	ActivityID       int32
	LanguageCode     string
	Tags             []string
	Tracking         Tracking
	ContestTrackings []ContestTracking
	EligibleOfficial bool
}

func EligibleOfficial(attachedContestOfficial []bool) bool {
	return slices.Contains(attachedContestOfficial, true)
}
