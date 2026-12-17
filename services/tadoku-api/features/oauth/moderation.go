package oauth

import (
	"slices"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

var errAppStatusChanged = errx.NewConflictError("the app's status does not allow this action").
	WithCode("app_status_changed", 0)

// ModeratedApp is an app as an administrator sees it. LastUsedAt is the latest use of any of its connections.
type ModeratedApp struct {
	App
	OwnerID    uuid.UUID
	LastUsedAt *time.Time
}

// Moderation is an administrator's approve, suspend, unsuspend, reject or delete of an app, with the reason every
// action but approve requires. Only ParseModeration builds one.
type Moderation struct {
	action string
	reason string
}

// ParseModeration checks an administrator's action and trims its reason.
func ParseModeration(action, reason string) (Moderation, error) {
	switch action {
	case "approve", "suspend", "unsuspend", "reject", "delete":
	default:
		return Moderation{}, errx.NewInvalidInputError("action must be approve, suspend, unsuspend, reject or delete")
	}
	reason = strings.TrimSpace(reason)
	if reason == "" && action != "approve" {
		return Moderation{}, errx.NewInvalidInputError("reason is required")
	}
	if utf8.RuneCountInString(reason) > 1000 {
		return Moderation{}, errx.NewInvalidInputError("reason must be at most 1000 characters")
	}
	return Moderation{action: action, reason: reason}, nil
}

// AuditAction names the moderation in the audit log, such as suspend_oauth_app.
func (m Moderation) AuditAction() string { return m.action + "_oauth_app" }

func (m Moderation) Reason() string { return m.reason }

// ModerationTarget is the app a moderation changed.
type ModerationTarget struct {
	OwnerID uuid.UUID
	Name    string
}

// storedStatus is an app's status columns.
type storedStatus struct {
	status     string
	approvedAt *time.Time
	reason     *string
	changedAt  *time.Time
}

// next is the status m gives an app in current at the instant at. Unsuspending returns an app Tadoku had approved to
// approved, and any other to needs_review. Delete keeps the status, since the app goes.
func (m Moderation) next(current storedStatus, at time.Time) (storedStatus, error) {
	allowed := map[string][]string{
		"approve":   {"needs_review"},
		"suspend":   {"needs_review", "approved"},
		"unsuspend": {"suspended"},
		"reject":    {"needs_review", "approved", "suspended"},
		"delete":    {"needs_review", "approved", "suspended", "rejected"},
	}
	if !slices.Contains(allowed[m.action], current.status) {
		return storedStatus{}, errAppStatusChanged
	}

	reason := m.reason
	switch m.action {
	case "approve":
		return storedStatus{status: "approved", approvedAt: &at}, nil
	case "suspend":
		return storedStatus{status: "suspended", approvedAt: current.approvedAt, reason: &reason, changedAt: &at}, nil
	case "unsuspend":
		if current.approvedAt != nil {
			return storedStatus{status: "approved", approvedAt: current.approvedAt}, nil
		}
		return storedStatus{status: "needs_review"}, nil
	case "reject":
		return storedStatus{status: "rejected", approvedAt: current.approvedAt, reason: &reason, changedAt: &at}, nil
	}
	return current, nil
}
