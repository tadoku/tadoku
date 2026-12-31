package oauth

import (
	"net/url"
	"regexp"
	"slices"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

const (
	codeLifetime         = time.Minute
	codePageCodeLifetime = 5 * time.Minute
	maxUnreviewedUsers   = 25
	codePagePath         = "/oauth/code"
	maxStateLength       = 512
)

var (
	errUnknownClient = errx.NewInvalidInputError("client_id is missing, repeated or unknown").
				WithCode("unknown_client", 0)
	errRedirectNotAllowed = errx.NewInvalidInputError("redirect_uri is missing, repeated or not one the app may use").
				WithCode("invalid_redirect_uri", 0)
	errAuthorizeAppNotActive = errx.NewInvalidInputError("client_id names a suspended or rejected app").
					WithCode("app_not_active", 0)
	errConsentNeedsRecentLogin = errx.NewUnauthorizedError("log in again to let an app add, edit and delete logs").
					WithCode("stale_session", 0)
	errAppFull = errx.NewConflictError("the app has 25 connected users and Tadoku has not approved it").
			WithCode("app_full", 0)

	codeChallengePattern = regexp.MustCompile(`^[A-Za-z0-9_-]{43}$`)
)

// Authorization is the outcome of checking an authorize request: Redirect when it fails in a way the app must hear
// about, Consent otherwise.
type Authorization struct {
	Redirect string
	Consent  *Consent
}

// Consent describes what the user is asked to allow. GrantedScopes are the scopes the user already allowed the app,
// and Granted means they cover every requested scope; Full means the app cannot connect another user until Tadoku
// approves it.
type Consent struct {
	DiscloseLogAttribution bool
	AppID                  uuid.UUID
	AppName                string
	OwnerID                uuid.UUID
	Reviewed               bool
	Scopes                 []Scope
	CodePage               bool
	Granted                bool
	GrantedScopes          []Scope
	Full                   bool
}

// Answer carries the learner's decision. Only a page that disclosed public credit may opt in.
type Answer struct {
	Allow               bool
	AllowLogAttribution bool
}

// Decision is the location for the browser after an authorize request. GrantID is the grant an allowed request
// connected; Denied is true when the user said no. Neither is set when the request was invalid.
// GrantedLogAttribution is true only when the learner opts in to public log credit during this decision.
// It does not indicate whether credit was already enabled.
type Decision struct {
	GrantedLogAttribution bool
	Location              string
	AppID                 uuid.UUID
	GrantID               *uuid.UUID
	Denied                bool
	Scopes                []Scope
}

type authorizeApp struct {
	published    bool
	id           uuid.UUID
	ownerID      uuid.UUID
	name         string
	status       AppStatus
	scopes       []Scope
	redirectURIs []string
	hasSecret    bool
}

// authorizeRequest is an authorize request whose app and redirect URL were accepted, so every later failure is
// reported to the app at redirectURI.
type authorizeRequest struct {
	redirectURI string
	state       *string
	scopes      []Scope
	challenge   string
	failure     string
}

// authorizeClient reads the parameters the error page decides on. They come before the app is known, so a request
// that repeats or omits them never redirects.
func authorizeClient(query string) (url.Values, string, error) {
	values, err := url.ParseQuery(query)
	clientID := values.Get("client_id")
	if err != nil || len(values["client_id"]) != 1 || clientID == "" || !readable(clientID) {
		return nil, "", errUnknownClient
	}
	return values, clientID, nil
}

// authorizeRedirect accepts redirect_uri when it is exactly one of the app's URLs or, for an app without a secret,
// a loopback IP URL on any port and path or the code page. It never accepts a fragment or user name.
func authorizeRedirect(values url.Values, app authorizeApp, codePage string) (string, error) {
	if len(values["redirect_uri"]) != 1 {
		return "", errRedirectNotAllowed
	}
	redirect := values.Get("redirect_uri")
	if strings.Contains(redirect, "#") {
		return "", errRedirectNotAllowed
	}
	if slices.Contains(app.redirectURIs, redirect) ||
		!app.hasSecret && (redirect == codePage || loopbackRedirect(redirect)) {
		return redirect, nil
	}
	return "", errRedirectNotAllowed
}

func loopbackRedirect(redirect string) bool {
	parsed, err := url.Parse(redirect)
	return err == nil && parsed.Scheme == "http" && validRedirectURI(redirect)
}

// parseAuthorize checks the rest of an authorize request against the app; failure is the OAuth error code to send to
// the app, empty when the request is valid.
func parseAuthorize(values url.Values, redirect string, allowed []Scope) authorizeRequest {
	request := authorizeRequest{redirectURI: redirect}
	if state := values["state"]; len(state) == 1 && len(state[0]) <= maxStateLength {
		request.state = &state[0]
	}
	for _, key := range []string{"response_type", "scope", "state", "code_challenge", "code_challenge_method"} {
		if len(values[key]) > 1 {
			request.failure = "invalid_request"
			return request
		}
	}

	switch {
	case len(values.Get("state")) > maxStateLength:
		request.failure = "invalid_request"
	case values.Get("response_type") != "code":
		request.failure = "unsupported_response_type"
		if values.Get("response_type") == "" {
			request.failure = "invalid_request"
		}
	case values.Get("code_challenge_method") != "S256" ||
		!codeChallengePattern.MatchString(values.Get("code_challenge")):
		request.failure = "invalid_request"
	default:
		request.challenge = values.Get("code_challenge")
		request.scopes, request.failure = requestedScopes(values.Get("scope"), allowed)
	}
	return request
}

func requestedScopes(raw string, allowed []Scope) ([]Scope, string) {
	var scopes []Scope
	for _, name := range strings.Fields(raw) {
		scope := Scope(name)
		if !slices.Contains(allowed, scope) {
			return nil, "invalid_scope"
		}
		if !slices.Contains(scopes, scope) {
			scopes = append(scopes, scope)
		}
	}
	if len(scopes) == 0 {
		return nil, "invalid_scope"
	}
	slices.Sort(scopes)
	return scopes, ""
}

// location adds the result to the redirect URL without re-encoding the query it already has, then state unchanged
// and iss.
func (r authorizeRequest) location(issuer, key, value string) string {
	var query strings.Builder
	query.WriteString(url.QueryEscape(key) + "=" + url.QueryEscape(value))
	if r.state != nil {
		query.WriteString("&state=" + url.QueryEscape(*r.state))
	}
	query.WriteString("&iss=" + url.QueryEscape(issuer))

	separator := "?"
	if strings.Contains(r.redirectURI, "?") {
		separator = "&"
	}
	return r.redirectURI + separator + query.String()
}
