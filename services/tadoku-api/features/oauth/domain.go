package oauth

import (
	"net/url"
	"slices"
	"strings"
	"time"
	"unicode"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/names"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

type Scope string

const (
	profileRead Scope = "profile:read"
	logsRead    Scope = "logs:read"
	logsWrite   Scope = "logs:write"
)

const accessTokenLifetime = time.Hour

// parseScopes accepts the scopes Tadoku issues, each at most once, and returns them sorted.
func parseScopes(raw []string) ([]Scope, error) {
	if len(raw) == 0 {
		return nil, errx.NewInvalidInputError("at least one scope is required")
	}

	scopes := make([]Scope, 0, len(raw))
	for _, value := range raw {
		scope := Scope(value)
		if scope != profileRead && scope != logsRead && scope != logsWrite {
			return nil, errx.NewInvalidInputError("scope must be profile:read, logs:read or logs:write")
		}
		if slices.Contains(scopes, scope) {
			return nil, errx.NewInvalidInputError("each scope may appear only once")
		}
		scopes = append(scopes, scope)
	}

	slices.Sort(scopes)
	return scopes, nil
}

// DevelopmentToken asks for an access token for UserID with the named scopes. Without an App, the token gets a new
// app that UserID owns with exactly those scopes; an App must allow every one of them.
type DevelopmentToken struct {
	UserID uuid.UUID
	App    *uuid.UUID
	Scopes []string
}

type IssuedToken struct {
	ID        uuid.UUID
	AppID     uuid.UUID
	GrantID   uuid.UUID
	Scopes    []Scope
	ExpiresAt time.Time
	Secret    string
}

// RevokedGrant is the grant a revocation ended. Revoked is false when the grant had already ended.
type RevokedGrant struct {
	ID      uuid.UUID
	UserID  uuid.UUID
	AppID   uuid.UUID
	Revoked bool
}

// AccessToken is a live access token. Scopes are those it may use now: the ones it was issued with that its grant
// and its app still allow. While Tadoku has Suspended its app, every request with it is refused.
type AccessToken struct {
	ID        uuid.UUID
	UserID    uuid.UUID
	AppID     uuid.UUID
	Scopes    []Scope
	Suspended bool
}

var (
	errAppLimitReached = errx.NewConflictError("an account can own at most 5 apps").WithCode("app_limit_reached", 0)
	errAppNotActive    = errx.NewConflictError("the app is suspended or rejected, or has no client secret").
				WithCode("app_not_active", 0)
	errAppNotFound  = errx.NewNotFoundError("app not found")
	ErrAppSuspended = errx.NewForbiddenError("app_suspended")
)

// AppStatus is AppNeedsReview, AppApproved, AppSuspended or AppRejected.
type AppStatus interface{ appStatus() }

type AppNeedsReview struct{}

type AppApproved struct{}

// AppSuspended keeps the app's connections but refuses its requests. Reason is shown to the owner, never to users.
type AppSuspended struct {
	At     time.Time
	Reason string
}

// AppRejected has ended every connection for good; the owner can only delete the app.
type AppRejected struct {
	At     time.Time
	Reason string
}

// appActive is true for an app that may be edited, connected and used: one that is neither suspended nor rejected.
func appActive(status AppStatus) bool {
	switch status.(type) {
	case AppNeedsReview, AppApproved:
		return true
	}
	return false
}

func (AppNeedsReview) appStatus() {}
func (AppApproved) appStatus()    {}
func (AppSuspended) appStatus()   {}
func (AppRejected) appStatus()    {}

// App is an app as its owner sees it. ConnectedUsers counts its active grants.
type App struct {
	Published      bool
	ID             uuid.UUID
	Name           string
	ClientID       string
	HasSecret      bool
	Scopes         []Scope
	RedirectURIs   []string
	Status         AppStatus
	ConnectedUsers int
	CreatedAt      time.Time
}

// NewApp is a developer's form for a new app. A Server app gets a client secret, which it must send for tokens.
type NewApp struct {
	Publish      bool
	Name         string
	Scopes       []string
	Server       bool
	RedirectURIs []string
}

// AppChange replaces an app's scopes and redirect URLs. Publish makes its profile public until deletion.
type AppChange struct {
	Publish      bool
	Scopes       []string
	RedirectURIs []string
}

// PublishedApp contains only the details that may appear on an active app's public page.
type PublishedApp struct {
	Name     string
	OwnerID  uuid.UUID
	Scopes   []Scope
	Reviewed bool
}

// CreatedApp carries the only copy of a server app's client secret; Secret is empty for an app without one. Jobs
// announce a production app to moderators.
type CreatedApp struct {
	App    App
	Secret string
	Jobs   []jobs.Job
}

// Connection is an active grant as its user sees it. Status is never AppRejected, and Scopes are those the app may
// still use.
type Connection struct {
	published      bool
	LogAttribution *bool
	AppID          uuid.UUID
	AppName        string
	OwnerID        uuid.UUID
	Status         AppStatus
	Scopes         []Scope
	ConnectedAt    time.Time
	LastUsedAt     *time.Time
	appScopes      []Scope
}

func parseAppName(raw string) (string, error) {
	name := strings.TrimSpace(raw)
	if strings.ContainsFunc(name, unicode.IsControl) {
		return "", errx.NewInvalidInputError("app name must not contain control characters").
			WithCode("app_name_format", 0)
	}
	if !names.Visible(name) {
		return "", errx.NewInvalidInputError("app name is required").WithCode("app_name_required", 0)
	}
	if length := utf8.RuneCountInString(name); length < 3 || length > 40 {
		return "", errx.NewInvalidInputError("app name must be 3 to 40 characters").WithCode("invalid_app_name", 0)
	}
	return name, nil
}

func parseAppScopes(raw []string) ([]Scope, error) {
	if len(raw) == 0 {
		return nil, errx.NewInvalidInputError("at least one scope is required").WithCode("scopes_required", 0)
	}
	return parseScopes(raw)
}

// parseRedirectURIs accepts absolute URLs without a fragment, user name or wildcard: https, http on a loopback IP,
// or a private-use scheme with a dot in it (RFC 8252). Authorize compares them byte for byte, so they are kept as
// written.
func parseRedirectURIs(raw []string) ([]string, error) {
	if len(raw) > maxRedirectURIs {
		return nil, errx.NewInvalidInputError("an app can list at most 10 redirect URLs").
			WithCode("invalid_redirect_uri", maxRedirectURIs+1)
	}
	for i, value := range raw {
		if strings.Contains(value, "*") {
			return nil, errx.NewInvalidInputError("redirect URLs cannot contain wildcards").
				WithCode("wildcard_redirect_uri", i+1)
		}
		if !validRedirectURI(value) {
			return nil, errx.NewInvalidInputError("redirect URL is not valid").WithCode("invalid_redirect_uri", i+1)
		}
	}
	return append([]string{}, raw...), nil
}

func validRedirectURI(value string) bool {
	unprintable := func(r rune) bool { return unicode.IsSpace(r) || unicode.IsControl(r) }
	if len(value) > 2048 || !utf8.ValidString(value) || strings.ContainsFunc(value, unprintable) ||
		strings.Contains(value, "#") {
		return false
	}
	parsed, err := url.Parse(value)
	if err != nil || parsed.User != nil {
		return false
	}

	switch parsed.Scheme {
	case "https":
		return parsed.Opaque == "" && parsed.Hostname() != ""
	case "http":
		return parsed.Opaque == "" && (parsed.Hostname() == "127.0.0.1" || parsed.Hostname() == "::1")
	default:
		return strings.Contains(parsed.Scheme, ".") && !slices.Contains(strings.Split(parsed.Scheme, "."), "") &&
			parsed.Opaque == "" && (parsed.Host != "" || parsed.Path != "")
	}
}

// readable is whether text is valid UTF-8 without a NUL byte, which a Postgres text value cannot hold.
func readable(text string) bool {
	return utf8.ValidString(text) && !strings.ContainsRune(text, 0)
}
