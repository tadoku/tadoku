package oauth

import (
	"crypto/sha256"
	"crypto/subtle"
	"encoding/base64"
	"net/url"
	"regexp"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

const (
	refreshTokenPrefix       = "tdk_ort_"
	refreshTokenIdleLifetime = 90 * 24 * time.Hour
	refreshGrace             = 30 * time.Second
)

var (
	errInvalidClient = errx.NewUnauthorizedError("client authentication failed").WithCode("invalid_client", 0)
	errInvalidGrant  = errx.NewInvalidInputError("code is invalid, expired, used or issued to another app").
				WithCode("invalid_grant", 0)
	errGrantEnded  = errx.NewInvalidInputError("the grant has ended").WithCode("invalid_grant", 0)
	errClientTwice = errx.NewInvalidInputError("client credentials must use either HTTP Basic or the form, not both").
			WithCode("invalid_request", 0)

	verifierPattern = regexp.MustCompile(`^[A-Za-z0-9._~-]{43,128}$`)
)

func invalidRequest(message string) error {
	return errx.NewInvalidInputError(message).WithCode("invalid_request", 0)
}

// ClientCredentials is how a token request names its app: HTTP Basic in Authorization, or client_id and
// client_secret in the form.
type ClientCredentials struct {
	Authorization string
	FormID        string
	FormSecret    string
}

// TokenRequest is a token endpoint form. GrantType decides which other fields count. Ambiguous is set when a parameter
// repeats or the URL carries a query, which RFC 6749 refuses as invalid_request.
type TokenRequest struct {
	Ambiguous    bool
	GrantType    string
	Code         string
	RedirectURI  string
	CodeVerifier string
	RefreshToken string
	DeviceCode   string
	Scope        string
}

// RevokeRequest is a revocation endpoint form; token_type_hint is ignored, as RFC 7009 allows.
type RevokeRequest struct {
	Ambiguous bool
	Token     string
}

// Client is the app a token request authenticated as. Only AuthenticateClient makes one, and only one it authenticated
// carries the app; the zero value authenticates nothing.
type Client struct {
	appID, ownerID uuid.UUID
	scopes         []Scope
}

// OwnerID is the user who owns the app, or uuid.Nil when the request named no app.
func (c Client) OwnerID() uuid.UUID {
	return c.ownerID
}

// Tokens is a token response: the only copies of the access and refresh tokens.
type Tokens struct {
	AccessToken  string
	RefreshToken string
	ExpiresIn    int
	Scopes       []Scope
}

type client struct {
	id, secret string
}

// parseClient reads the client's credentials: HTTP Basic carries the form-encoded client ID and secret (RFC 6749
// 2.3.1). A request may not authenticate both ways, and a form client_id must match the Basic one. The client ID is
// set whenever it can be read, even with an error, so the caller can still find the app.
func parseClient(credentials ClientCredentials) (client, error) {
	scheme, encoded, found := strings.Cut(credentials.Authorization, " ")
	if !found || !strings.EqualFold(scheme, "Basic") {
		return client{id: credentials.FormID, secret: credentials.FormSecret}, nil
	}

	decoded, err := base64.StdEncoding.DecodeString(encoded)
	rawID, rawSecret, colon := strings.Cut(string(decoded), ":")
	id, idErr := url.QueryUnescape(rawID)
	secret, secretErr := url.QueryUnescape(rawSecret)
	presented := client{id: id, secret: secret}
	switch {
	case err != nil || !colon || idErr != nil || secretErr != nil:
		if err == nil && colon && idErr == nil {
			return client{id: id}, errInvalidClient
		}
		return client{id: credentials.FormID}, errInvalidClient
	case credentials.FormSecret != "":
		return presented, errClientTwice
	case credentials.FormID != "" && credentials.FormID != id:
		return presented, errInvalidClient
	}
	return presented, nil
}

// secretMatches compares a presented secret with the stored hash in constant time; an app without a secret accepts
// only a request without one.
func secretMatches(presented string, stored *string) bool {
	if stored == nil {
		return presented == ""
	}
	return presented != "" && subtle.ConstantTimeCompare([]byte(tokenHash(presented)), []byte(*stored)) == 1
}

// verifierMatches checks PKCE S256: BASE64URL(SHA256(verifier)) equals the stored challenge, in constant time.
func verifierMatches(verifier, challenge string) bool {
	sum := sha256.Sum256([]byte(verifier))
	computed := base64.RawURLEncoding.EncodeToString(sum[:])
	return subtle.ConstantTimeCompare([]byte(computed), []byte(challenge)) == 1
}

func checkCodeExchange(request TokenRequest) error {
	switch {
	case request.Code == "":
		return invalidRequest("code is required")
	case request.RedirectURI == "":
		return invalidRequest("redirect_uri is required")
	case !verifierPattern.MatchString(request.CodeVerifier):
		return invalidRequest("code_verifier must be 43 to 128 unreserved characters")
	}
	return nil
}
