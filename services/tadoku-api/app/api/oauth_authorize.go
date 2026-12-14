package api

import (
	"context"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type OAuthConsent = oauth.Consent

// OAuthAuthorization is the authorize page's next step: Redirect to follow, or Consent to show with the app owner's
// display name.
type OAuthAuthorization struct {
	Redirect         string
	Consent          *OAuthConsent
	OwnerDisplayName string
}

func (a *Application) OAuthAuthorization(
	ctx context.Context,
	header identity.CookieHeader,
	query string,
) (OAuthAuthorization, error) {
	userID, err := a.oauthAccount(ctx, header, false)
	if err != nil {
		return OAuthAuthorization{}, err
	}
	issuer, err := a.identity.AccountOrigin(ctx)
	if err != nil {
		return OAuthAuthorization{}, err
	}
	authorization, err := a.oauth.Authorize(ctx, userID, query, issuer)
	if err != nil || authorization.Consent == nil {
		return OAuthAuthorization{Redirect: authorization.Redirect}, err
	}

	owner := authorization.Consent.OwnerID
	names, err := a.profile.DisplayNames(ctx, []uuid.UUID{owner})
	if err != nil {
		return OAuthAuthorization{}, err
	}
	return OAuthAuthorization{Consent: authorization.Consent, OwnerDisplayName: names[owner]}, nil
}

// DecideOAuthAuthorization answers an authorize request and returns where to send the browser. A banned account can
// deny but not allow.
func (a *Application) DecideOAuthAuthorization(
	ctx context.Context,
	header identity.CookieHeader,
	query string,
	allow bool,
) (string, error) {
	session, signedIn, err := a.oauthSession(ctx, header)
	if err != nil {
		return "", err
	}
	if !signedIn {
		return "", errx.NewUnauthorizedError("a valid session is required")
	}
	userID := session.Account.ID
	if allow {
		if err := a.roles.RequireNotBanned(ctx, userID); err != nil {
			return "", err
		}
	}
	issuer, err := a.identity.AccountOrigin(ctx)
	if err != nil {
		return "", err
	}

	now := timex.Now(ctx)
	var location string
	err = postgres.RunInTransaction(ctx, a.db, func(ctx postgres.TxContext) error {
		decision, err := a.oauth.Decide(ctx, userID, query, issuer, allow, session.RecentLogin(now), now)
		if err != nil {
			return err
		}
		location = decision.Location
		return a.recordConsent(ctx, userID, decision)
	})
	if err != nil {
		return "", err
	}
	return location, nil
}

func (a *Application) recordConsent(ctx postgres.TxContext, userID uuid.UUID, decision oauth.Decision) error {
	event := audit.Event{
		ActorID:  userID,
		Subject:  &userID,
		Metadata: map[string]any{"app_id": decision.AppID, "scopes": decision.Scopes},
	}
	switch {
	case decision.GrantID != nil:
		event.Action = "grant_oauth_consent"
		event.Metadata["grant_id"] = *decision.GrantID
	case decision.Denied:
		event.Action = "deny_oauth_consent"
	default:
		return nil
	}
	return a.audit.Record(ctx, event)
}
