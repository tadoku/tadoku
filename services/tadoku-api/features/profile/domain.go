package profile

import (
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

var (
	ErrLocalUserNotFound         = errx.NewNotFoundError("local user not found")
	ErrAccountDeletionInProgress = errx.NewConflictError("account deletion in progress")
	ErrDeletionNotRequested      = errx.NewConflictError("account deletion was not requested")
	ErrAvatarNotFound            = errx.NewNotFoundError("avatar not found")
)

type userDeletionState struct {
	DeletionLocked bool
	Deleted        bool
}

func (s userDeletionState) requireDeletable() error {
	switch {
	case s.Deleted:
		return ErrLocalUserNotFound
	case s.DeletionLocked:
		return ErrAccountDeletionInProgress
	}
	return nil
}

type User struct {
	ID          string
	DisplayName string
	Email       string
	CreatedAt   string
	Role        string
	// DeletionFiled is true once the account's deletion is filed and locks it, until the deletion completes.
	DeletionFiled bool
}

func (User) isFoundUser() {}

type DeletedUser struct {
	ID          uuid.UUID
	DisplayName string
	DeletedAt   time.Time
}

func (DeletedUser) isFoundUser() {}

// FoundUser is a User, whose account exists, or a DeletedUser, whose deletion has completed.
type FoundUser interface {
	isFoundUser()
}

type UserList struct {
	Users     []User
	TotalSize int
}

type PublicProfile struct {
	DisplayName string
	CreatedAt   time.Time
}

type Avatar struct {
	ContentType string
	Image       []byte
}

// Deletion is an account whose deletion was filed, with one of its account.delete jobs; Job is nil when none
// matches.
type Deletion struct {
	UserID   uuid.UUID
	LockedAt time.Time
	Deleted  *time.Time
	Job      *DeletionJob
}

type DeletionJob struct {
	ID        int64
	State     string
	Attempts  int32
	LastError *string
	ReplayOf  *int64
}

// storableText reports whether PostgreSQL text can hold s, which excludes NUL and invalid UTF-8.
func storableText(s string) bool {
	return utf8.ValidString(s) && strings.IndexByte(s, 0) < 0
}
