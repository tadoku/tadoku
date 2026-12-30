package identity

import (
	"crypto/sha256"
	"encoding/hex"
	"errors"
	"net/netip"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/mail"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

var (
	ErrStaleSession = &Error{
		"stale_session", errx.NewUnauthorizedError("log in again to change email or password or delete the account"),
	}
	ErrInvalidRecoveryToken = &Error{
		"invalid_recovery_token", errx.NewInvalidInputError("invalid or expired recovery token"),
	}
	ErrRegistrationThrottled = &Error{
		"throttled", errx.NewThrottledError("too many registration attempts; try again later"),
	}
	ErrRecoveryThrottled = &Error{
		"throttled", errx.NewThrottledError("too many recovery requests; try again later"),
	}
	ErrAdminAccount = &Error{
		"admin_account", errx.NewConflictError("remove the administrator role before deleting this account"),
	}
	ErrBannedAccount = &Error{
		"banned_account", errx.NewConflictError("a banned account cannot be deleted through self-service"),
	}
	ErrConfirmationMismatch = &Error{
		"confirmation_mismatch", errx.NewInvalidInputError("the email address does not match the account"),
	}
	ErrWrongPassword   = &Error{"wrong_password", errx.NewUnauthorizedError("invalid email or password")}
	ErrEmailTaken      = &Error{"email_taken", errx.NewConflictError("email is already registered")}
	ErrThrottled       = &Error{"throttled", errx.NewThrottledError("too many login attempts; try again later")}
	errAccountNotFound = errors.New("identity account not found")
	errSessionNotFound = errors.New("identity session not found")

	errCountersUnavailable = errors.New("identity throttle counters unavailable")
)

type accountStatus int

const (
	accountActive accountStatus = iota + 1
	accountInactive
	accountDeletionLocked
	accountDeleted
)

// usable reports whether the account may sign in, hold a session and recover its password. The CreateSession,
// LockRecoveryAccount and LockAccount guards in sql/identity/identity.sql repeat this rule atomically; change them
// together.
func (s accountStatus) usable() bool { return s == accountActive }

type Account struct {
	ID          uuid.UUID
	Email       Email
	DisplayName DisplayName
	CreatedAt   time.Time
}

type Session interface{ session() }
type GuestSession struct{}

func (GuestSession) session() {}

type AuthenticatedSession struct {
	Account         Account
	AuthenticatedAt time.Time
	ExpiresAt       time.Time
}

func (AuthenticatedSession) session() {}

// RecentLogin reports whether email and password changes and account deletion are allowed; when it is false they
// return ErrStaleSession.
func (s AuthenticatedSession) RecentLogin(now time.Time) bool {
	age := now.Sub(s.AuthenticatedAt)
	return age >= 0 && age <= time.Hour
}

type Cookie struct {
	Name, Value, Domain string
	Expires             time.Time
	MaxAge              int
}
type LoginResult struct {
	Session AuthenticatedSession
	Cookie  Cookie
}

// Registration's Decoy is the sign-up form's hidden field, which people leave empty.
type Registration struct {
	Email, DisplayName, Password, IP, Decoy string
	Device                                  Device
}
type Login struct {
	Email, Password, IP string
	Device              Device
}
type Recovery struct{ Email, ReturnTo, IP string }
type RecoveryResult struct{ Emails []mail.Message }
type RecoveryLogin struct {
	Login      LoginResult
	RedirectTo string
}
type ProfileSettings struct{ Email, DisplayName *string }
type ProfileResult struct {
	Account Account
	Emails  []mail.Message
}
type ListAccounts struct {
	Query  string
	Limit  int
	Cursor string
}
type AccountPage struct {
	Accounts   []Account
	NextCursor string
}
type AccountList struct {
	Accounts  []Account
	TotalSize int
}

type ListSignIns struct {
	UserID uuid.UUID
	Page   paging.Page
}
type SignInPage struct {
	SignIns       []SignIn
	TotalSize     int
	NextPageToken string
}
type SignIn struct {
	SignedInAt          time.Time
	Method              string
	Browser             string
	BrowserMajorVersion *int32
	OS                  string
	IPAddress           *netip.Addr
	UserAgent           *string
}

type CookieHeader string
type RecoveryToken string

func hashToken(raw string) string {
	digest := sha256.Sum256([]byte(raw))
	return hex.EncodeToString(digest[:])
}
