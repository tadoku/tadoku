package email

import (
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/mail"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

type Status string

const (
	StatusPending Status = "pending"
	StatusSent    Status = "sent"
	StatusHeld    Status = "held"
	StatusFailed  Status = "failed"
)

type Delivery interface{ delivery() }
type Pending struct{}

func (Pending) delivery() {}

type Sent struct {
	At                time.Time
	ProviderMessageID string
}

func (Sent) delivery() {}

type Held struct{}

func (Held) delivery() {}

type Failed struct{ Error string }

func (Failed) delivery() {}

// HTML is nil for the plain-text fallback render.
type Content struct {
	Subject, Text string
	HTML          *string
}

// Content is nil until the first send attempt renders the email. Text is the plain-text message Write stores in
// emails.subject and emails.body for workers that predate email_contents; it is nil when those columns are empty.
type Email struct {
	ID              uuid.UUID
	Tenant          tenant.Key
	Template        mail.Template
	Recipient       string
	RecipientUserID *uuid.UUID
	Params          map[string]string
	Content         *Content
	Text            *Content
	Delivery        Delivery
	CreatedAt       time.Time
}
type Filter struct {
	Recipient string
	Template  mail.Template
	Status    Status
	Since     *time.Time
	Limit     int
	Cursor    string
}
type Page struct {
	Emails     []Email
	NextCursor string
}
type WriteResult struct {
	EmailID uuid.UUID
	Jobs    []jobs.Job
}
