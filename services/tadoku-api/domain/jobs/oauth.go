package jobs

import (
	"errors"

	"github.com/google/uuid"
)

const OAuthAnnounceAppV1 Type = "oauth.announce_app.v1"

// AnnounceOAuthAppV1 posts a new app to the moderators' Discord channel. Name, Scopes and Server describe the app as
// it was created; the owner's display name is read when the job runs. A replay posts the notice again, and there is no
// cancel path.
type AnnounceOAuthAppV1 struct {
	OwnerID uuid.UUID `json:"owner_id"`
	Name    string    `json:"name"`
	Scopes  []string  `json:"scopes"`
	Server  bool      `json:"server"`
}

func (AnnounceOAuthAppV1) Type() Type { return OAuthAnnounceAppV1 }
func (AnnounceOAuthAppV1) job()       {}
func (j AnnounceOAuthAppV1) Validate() error {
	if j.OwnerID == uuid.Nil {
		return errors.New("owner_id must be a nonzero UUID")
	}
	if j.Name == "" || len(j.Scopes) == 0 {
		return errors.New("name and scopes must not be empty")
	}
	return nil
}
