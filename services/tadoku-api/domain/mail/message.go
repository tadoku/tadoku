package mail

import (
	netmail "net/mail"
	"strings"

	"github.com/google/uuid"
)

type Template string

const (
	AccountRecovery     Template = "account.recovery"
	AccountEmailChanged Template = "account.email_changed"
	AccountDeleted      Template = "account.deleted"
)

// Message's RecipientUserID is the user the message is written to, or nil when no user is known. It is stored
// beside the email and never rendered, so it must not appear in Params.
type Message struct {
	Template        Template
	Recipient       string
	RecipientUserID *uuid.UUID
	Params          map[string]string
}

// The email writer renders only addresses that pass; check a stored address with it before relying on mail to it.
func ValidAddress(value string) bool {
	parsed, err := netmail.ParseAddress(value)
	return err == nil && parsed.Address == value && len(value) <= 320 && !strings.ContainsAny(value, "\r\n")
}
