package jobs

import (
	"errors"

	"github.com/google/uuid"
)

// SendEmailV1 delivers the stored email EmailID. It completes without sending when the email is missing, already
// sent or held, so replay sends only a pending or failed email. There is no cancel path.
type SendEmailV1 struct {
	EmailID uuid.UUID `json:"email_id"`
}

const EmailSendV1 Type = "email.send.v1"

func (SendEmailV1) Type() Type { return EmailSendV1 }
func (SendEmailV1) job()       {}
func (j SendEmailV1) Validate() error {
	if j.EmailID == uuid.Nil {
		return errors.New("email_id must be a nonzero UUID")
	}
	return nil
}
