package identity

import (
	"context"
	"crypto/rand"
	"encoding/base64"
	"errors"
	"net/url"
	"strings"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/domain/mail"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type RecoveryRequest struct {
	email Email
	link  string
	token string
}

// AdmitRecovery must run before the application's business transaction. A nil request without an error
// means admission suppressed the recipient; answer exactly as for an unknown address.
func (s *Service) AdmitRecovery(ctx context.Context, recovery Recovery) (*RecoveryRequest, error) {
	email, err := ParseEmail(recovery.Email)
	if err != nil {
		return nil, err
	}
	if _, err := s.RecoverySettingsURL(ctx, &recovery.ReturnTo); err != nil {
		return nil, err
	}

	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		return nil, err
	}
	token := base64.RawURLEncoding.EncodeToString(secret)
	base, err := s.appURL(ctx, "")
	if err != nil {
		return nil, err
	}
	origin := strings.TrimSuffix(base, "/")
	if err := ValidateOrigin(origin); err != nil {
		return nil, err
	}
	link := origin + "/api/internal/identity/recovery/" + token +
		"?return_to=" + url.QueryEscape(recovery.ReturnTo)
	if len(link) > 4096 {
		return nil, &Error{
			"invalid_return_to", errx.NewInvalidInputError("return_to makes the recovery link exceed 4096 bytes"),
		}
	}

	attempts, err := s.throttle.countRecovery(ctx, throttleWindow, recoveryClientLimit, email, recovery.IP)
	if err != nil {
		return nil, errx.NewUnavailableError("recovery admission unavailable", err)
	}
	if attempts.client > recoveryClientLimit {
		return nil, ErrRecoveryThrottled
	}
	if attempts.recipient > recoveryRecipientLimit {
		return nil, nil
	}
	return &RecoveryRequest{email: email, link: link, token: token}, nil
}

// WriteRecovery requires the application's business transaction, including email writes and enqueue.
func (s *Service) WriteRecovery(ctx context.Context, request RecoveryRequest) (RecoveryResult, error) {
	credential, err := usableAccount(s.repository.lockRecoveryAccount(ctx, request.email))
	if errors.Is(err, errAccountNotFound) {
		return RecoveryResult{}, nil
	}
	if err != nil {
		return RecoveryResult{}, err
	}
	err = s.repository.createRecoveryToken(
		ctx,
		credential.account.ID,
		hashToken(request.token),
		timex.Now(ctx).Add(time.Hour),
	)
	if err != nil {
		return RecoveryResult{}, err
	}
	return RecoveryResult{Emails: []mail.Message{{
		Template:        mail.AccountRecovery,
		Recipient:       credential.account.Email.recipient(),
		RecipientUserID: &credential.account.ID,
		Params:          map[string]string{"recovery_url": request.link},
	}}}, nil
}

// ConsumeRecovery requires the application's business transaction through the new session write.
func (s *Service) ConsumeRecovery(
	ctx context.Context,
	raw RecoveryToken,
	device Device,
	redirect RecoveryRedirect,
) (RecoveryLogin, error) {
	if !validSessionToken(string(raw)) {
		return RecoveryLogin{}, ErrInvalidRecoveryToken
	}
	hash := hashToken(string(raw))
	id, err := s.repository.recoveryAccount(ctx, hash)
	if err != nil {
		return RecoveryLogin{}, err
	}
	credential, err := usableAccount(s.repository.lockAccount(ctx, id))
	if errors.Is(err, errAccountNotFound) {
		return RecoveryLogin{}, ErrInvalidRecoveryToken
	}
	if err != nil {
		return RecoveryLogin{}, err
	}
	if err := s.repository.useRecoveryToken(ctx, hash, timex.Now(ctx)); err != nil {
		return RecoveryLogin{}, err
	}
	if err := s.repository.invalidateRecoveryTokens(ctx, id, timex.Now(ctx)); err != nil {
		return RecoveryLogin{}, err
	}
	if err := s.repository.revokeOtherSessions(ctx, id, ""); err != nil {
		return RecoveryLogin{}, err
	}

	login, err := s.loginSession(ctx, credential, signInRecoveryLink, device)
	if err != nil {
		return RecoveryLogin{}, err
	}
	return RecoveryLogin{Login: login, RedirectTo: redirect.url}, nil
}

type RecoveryRedirect struct{ url string }

func (s *Service) RecoverySettingsURL(ctx context.Context, returnTo *string) (RecoveryRedirect, error) {
	location, err := s.accountURL(ctx, "?edit=password", returnTo)
	if err != nil {
		return RecoveryRedirect{}, err
	}
	if err := ValidateReturnTo(location); err != nil {
		return RecoveryRedirect{}, &Error{
			"invalid_return_to",
			errx.NewInvalidInputError("return_to makes the Settings URL invalid or exceed 2048 bytes"),
		}
	}
	return RecoveryRedirect{url: location}, nil
}

// InvalidRecoveryLink redirects to the account page that says a recovery link is invalid and offers a new one.
func (s *Service) InvalidRecoveryLink(ctx context.Context, returnTo *string) (RecoveryLogin, error) {
	location, err := s.accountURL(ctx, "recovery?error="+ErrInvalidRecoveryToken.Code, returnTo)
	return RecoveryLogin{RedirectTo: location}, err
}

func (s *Service) accountURL(ctx context.Context, page string, returnTo *string) (string, error) {
	origin, err := s.AccountOrigin(ctx)
	if err != nil {
		return "", err
	}
	if err := ValidateOrigin(origin); err != nil {
		return "", err
	}
	location := origin + "/" + page
	if returnTo != nil {
		if err := ValidateReturnTo(*returnTo); err != nil {
			return "", err
		}
		location += "&return_to=" + url.QueryEscape(*returnTo)
	}
	return location, nil
}

// AccountOrigin is the tenant's account site without a trailing slash, such as https://account.tadoku.app.
func (s *Service) AccountOrigin(ctx context.Context) (string, error) {
	location, err := s.appURL(ctx, "account")
	return strings.TrimSuffix(location, "/"), err
}

func (s *Service) appURL(ctx context.Context, app string) (string, error) {
	key, ok := tenant.FromContext(ctx)
	if !ok {
		return "", errx.NewUnavailableError("tenant is required for recovery links", nil)
	}
	host := s.cookieDomain
	if app != "" {
		host = app + "." + host
	}
	if key != tenant.Production() {
		_, route, found := strings.Cut(key.String(), "/")
		if !found {
			return "", errx.NewUnavailableError("tenant key has no route for recovery links", nil)
		}
		if s.cookieDomain == "tadoku.app" {
			host = "preview.tadoku.app"
			if app != "" {
				host = app + "." + host
			}
		}
		host = route + "." + host
	}
	return "https://" + host + "/", nil
}
