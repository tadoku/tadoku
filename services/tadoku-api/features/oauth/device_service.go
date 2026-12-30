package oauth

import (
	"cmp"
	"context"
	"crypto/rand"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

const (
	DeviceGrantType    = "urn:ietf:params:oauth:grant-type:device_code"
	deviceCodeLifetime = 10 * time.Minute
	devicePollInterval = 5 * time.Second
	devicePollJitter   = time.Second
	devicePath         = "/device"
	userCodeLetters    = "BCDFGHJKLMNPQRSTVWXYZ"
)

var (
	errDeviceCodeInvalid = errx.NewInvalidInputError("user_code is not one Tadoku issued").
				WithCode("device_code_invalid", 0)
	errDeviceCodeExpired = errx.NewInvalidInputError("user_code has expired").WithCode("device_code_expired", 0)
	errDeviceCodeUsed    = errx.NewConflictError("user_code has already been answered").WithCode("device_code_used", 0)

	errAuthorizationPending = errx.NewInvalidInputError("the user has not answered yet").
				WithCode("authorization_pending", 0)
	errSlowDown     = errx.NewInvalidInputError("polling faster than the interval").WithCode("slow_down", 0)
	errAccessDenied = errx.NewInvalidInputError("the user denied access").WithCode("access_denied", 0)
	errExpiredToken = errx.NewInvalidInputError("the device code has expired").WithCode("expired_token", 0)
)

// DeviceRequest is a device authorization form. Ambiguous is set as for TokenRequest.
type DeviceRequest struct {
	Ambiguous bool
	Scope     string
}

// DeviceAuthorization answers a device authorization request: the app shows UserCode and VerificationURI, then polls
// the token endpoint with DeviceCode, the only copy of it.
type DeviceAuthorization struct {
	DeviceCode      string
	UserCode        string
	VerificationURI string
	ExpiresIn       int
	Interval        int
}

// AuthorizeDevice starts a device sign-in for the client AuthenticateClient returned. issuer is the tenant's account
// origin, where the user enters the code.
func (s *Service) AuthorizeDevice(
	ctx context.Context,
	client Client,
	request DeviceRequest,
	issuer string,
	at time.Time,
) (DeviceAuthorization, error) {
	switch {
	case client.appID == uuid.Nil:
		return DeviceAuthorization{}, errInvalidClient
	case request.Ambiguous:
		return DeviceAuthorization{}, invalidRequest(
			"client_id, client_secret and scope must each appear once, in the form body")
	}
	scopes, failure := requestedScopes(request.Scope, client.scopes)
	if failure != "" {
		return DeviceAuthorization{}, errx.NewInvalidInputError("scope must name scopes the app is allowed").
			WithCode(failure, 0)
	}

	deviceCode, err := randomText(32)
	if err != nil {
		return DeviceAuthorization{}, err
	}
	for attempt := 0; ; attempt++ {
		userCode, err := randomUserCode()
		if err != nil {
			return DeviceAuthorization{}, err
		}
		inserted, err := s.repository.insertDeviceCode(ctx, tokenHash(deviceCode), userCode, client.appID, scopes,
			at.Add(deviceCodeLifetime))
		if err != nil || (!inserted && attempt == 4) {
			return DeviceAuthorization{}, cmp.Or[error](err, errx.NewUnavailableError("no free user code", nil))
		}
		if inserted {
			return DeviceAuthorization{
				DeviceCode:      deviceCode,
				UserCode:        userCode[:4] + "-" + userCode[4:],
				VerificationURI: issuer + devicePath,
				ExpiresIn:       int(deviceCodeLifetime / time.Second),
				Interval:        int(devicePollInterval / time.Second),
			}, nil
		}
	}
}

// randomUserCode is eight letters without vowels, uniformly random (about 35 bits): a byte counts only below 252, the
// largest multiple of 21 under 256.
func randomUserCode() (string, error) {
	var code strings.Builder
	for code.Len() < 8 {
		var b [1]byte
		if _, err := rand.Read(b[:]); err != nil {
			return "", err
		}
		if b[0] < 252 {
			code.WriteByte(userCodeLetters[b[0]%21])
		}
	}
	return code.String(), nil
}

// FindDevice describes the consent for the device sign-in whose code the user entered. Every entry counts against the
// user's 10 a quarter hour, so codes cannot be guessed.
func (s *Service) FindDevice(ctx context.Context, userID uuid.UUID, entered string) (Consent, error) {
	code, err := s.ChargeUserCode(ctx, userID, entered)
	if err != nil {
		return Consent{}, err
	}
	device, found, err := s.repository.findDeviceCode(ctx, code.value)
	if err != nil || !found {
		return Consent{}, cmp.Or[error](err, errDeviceCodeInvalid)
	}
	app, found, err := s.repository.findAuthorizeApp(ctx, device.clientID)
	if err != nil {
		return Consent{}, err
	}
	scopes, err := checkDevice(device, app, found, timex.Now(ctx))
	if err != nil {
		return Consent{}, err
	}
	return s.consent(ctx, userID, app, scopes)
}

// DecideDevice answers the device sign-in for the code the user entered, checking it again with the app and the code
// locked. Allowing connects the app as an authorize request does; the app then gets tokens on its next poll.
func (s *Service) DecideDevice(
	ctx postgres.TxContext,
	userID uuid.UUID,
	code UserCode,
	answer Answer,
	recentLogin bool,
	at time.Time,
) (Decision, error) {
	device, found, err := s.repository.findDeviceCode(ctx, code.value)
	if err != nil || !found {
		return Decision{}, cmp.Or[error](err, errDeviceCodeInvalid)
	}
	app, found, err := s.repository.lockAuthorizeApp(ctx, device.clientID)
	if err != nil {
		return Decision{}, err
	}
	device, locked, err := s.repository.lockDeviceCodeByUserCode(ctx, code.value)
	if err != nil || !locked || device.appID != app.id {
		return Decision{}, cmp.Or[error](err, errDeviceCodeInvalid)
	}
	scopes, err := checkDevice(device, app, found, at)
	if err != nil {
		return Decision{}, err
	}

	decision := Decision{AppID: app.id, Scopes: scopes}
	if !answer.Allow {
		decision.Denied = true
		return decision, s.repository.decideDeviceCode(ctx, device.hash, "denied", nil)
	}
	grantID, optedIn, err := s.allow(ctx, userID, app, scopes, answer, recentLogin, at)
	if err != nil {
		return Decision{}, err
	}
	decision.GrantID = &grantID
	decision.GrantedLogAttribution = optedIn
	return decision, s.repository.decideDeviceCode(ctx, device.hash, "approved", &grantID)
}

// UserCode is a user code an entry was counted for, as Tadoku stores it: the letters without the dash, spaces or case
// the user typed.
type UserCode struct {
	value string
}

// ChargeUserCode counts one entry against the user's budget in Valkey, so it runs before a transaction, and returns the
// code the user entered.
func (s *Service) ChargeUserCode(ctx context.Context, userID uuid.UUID, entered string) (UserCode, error) {
	throttled, wait, err := s.throttle.charge(ctx,
		budget{name: "user:" + userID.String() + ":device-entries", limit: 10, window: 15 * time.Minute},
	)
	if err != nil {
		return UserCode{}, err
	}
	if throttled {
		return UserCode{}, errx.NewThrottledErrorAfter("too many code entries", wait).WithCode("throttled", 0)
	}
	userCode := strings.Map(func(r rune) rune {
		if r == '-' || r == ' ' {
			return -1
		}
		return r
	}, strings.ToUpper(strings.TrimSpace(entered)))
	if len(userCode) != 8 || strings.Trim(userCode, userCodeLetters) != "" {
		return UserCode{}, errDeviceCodeInvalid
	}
	return UserCode{value: userCode}, nil
}

// checkDevice returns the scopes a pending, unexpired device sign-in still asks of an active app.
func checkDevice(device deviceRow, app authorizeApp, found bool, at time.Time) ([]Scope, error) {
	scopes := effectiveScopes(device.scopes, app.scopes)
	switch {
	case !found || !appActive(app.status) || len(scopes) == 0:
		return nil, errDeviceCodeInvalid
	case device.status != "pending":
		return nil, errDeviceCodeUsed
	case !at.Before(device.expiresAt):
		return nil, errDeviceCodeExpired
	}
	return scopes, nil
}

// redeemDevice answers a poll. Once the user allowed, it locks the grant before the device code, the order of every
// writer of a grant's rows, then issues tokens once; a code allowed after the unlocked read answers
// authorization_pending until the next poll. Locking the device code makes polls and the user's answer go one at a
// time. Each poll records its time: one more than a second sooner than the interval gets slow_down and raises the
// interval by 5 seconds for every later poll. The second absorbs network jitter for clients that poll on a fixed
// ticker, as golang.org/x/oauth2 does. Refusals are sent after the poll commits.
func (s *Service) redeemDevice(ctx postgres.TxContext, client Client, request TokenRequest) (TokenResult, error) {
	if request.DeviceCode == "" {
		return TokenResult{}, invalidRequest("device_code is required")
	}
	hash := tokenHash(request.DeviceCode)
	grantID, approved, err := s.repository.findDeviceGrant(ctx, hash)
	if err != nil {
		return TokenResult{}, err
	}
	var grant grantLock
	if approved {
		if grant, err = s.repository.lockGrantByID(ctx, grantID); err != nil {
			return TokenResult{}, err
		}
	}
	device, found, err := s.repository.lockDeviceCode(ctx, hash)
	if err != nil || !found || device.appID != client.appID || device.status == "redeemed" {
		return TokenResult{}, cmp.Or[error](err, errInvalidGrant)
	}
	now := timex.Now(ctx)
	if !now.Before(device.expiresAt) {
		return TokenResult{}, errExpiredToken
	}

	interval := device.interval
	early := device.lastPolledAt != nil && now.Sub(*device.lastPolledAt) < interval-devicePollJitter
	if early {
		interval += devicePollInterval
	}
	if err := s.repository.pollDeviceCode(ctx, device.hash, now, interval); err != nil {
		return TokenResult{}, err
	}
	switch {
	case device.status == "denied":
		return TokenResult{Refusal: errAccessDenied}, nil
	case early:
		return TokenResult{Refusal: errSlowDown}, nil
	case device.status == "pending" || !approved:
		return TokenResult{Refusal: errAuthorizationPending}, nil
	}

	scopes := effectiveScopes(effectiveScopes(device.scopes, grant.scopes), grant.appScopes)
	if grant.revoked || !appActive(grant.appStatus) || len(scopes) == 0 {
		return TokenResult{}, errInvalidGrant
	}
	if err := s.repository.decideDeviceCode(ctx, device.hash, "redeemed", device.grantID); err != nil {
		return TokenResult{}, err
	}
	tokens, err := s.issueTokens(ctx, *device.grantID, uuidx.New(ctx), scopes, now)
	return TokenResult{Tokens: tokens}, err
}
