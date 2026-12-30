package oauth

import (
	"context"
	"net/url"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

// Authorize checks an authorize request for the signed-in user against the app it names. issuer is the tenant's
// account origin: the iss of every redirect and the base of the code page. An error is for the error page and never
// redirects.
func (s *Service) Authorize(ctx context.Context, userID uuid.UUID, query, issuer string) (Authorization, error) {
	values, clientID, err := authorizeClient(query)
	if err != nil {
		return Authorization{}, err
	}
	app, found, err := s.repository.findAuthorizeApp(ctx, clientID)
	if err != nil {
		return Authorization{}, err
	}
	request, err := checkAuthorize(values, app, found, issuer)
	if err != nil {
		return Authorization{}, err
	}
	if request.failure != "" {
		return Authorization{Redirect: request.location(issuer, "error", request.failure)}, nil
	}

	consent, err := s.consent(ctx, userID, app, request.scopes)
	if err != nil {
		return Authorization{}, err
	}
	consent.CodePage = request.redirectURI == issuer+codePagePath
	return Authorization{Consent: &consent}, nil
}

// consent describes asking the user to let the app use scopes.
func (s *Service) consent(ctx context.Context, userID uuid.UUID, app authorizeApp, scopes []Scope) (Consent, error) {
	granted, others, err := s.repository.findConsent(ctx, app.id, userID)
	if err != nil {
		return Consent{}, err
	}
	allowed := effectiveScopes(granted, app.scopes)
	return Consent{
		AppID:                  app.id,
		AppName:                app.name,
		DiscloseLogAttribution: app.published && newWriteAccess(scopes, allowed),
		OwnerID:                app.ownerID,
		Reviewed:               app.status == AppApproved{},
		Scopes:                 scopes,
		Granted: granted != nil && !slices.ContainsFunc(scopes, func(scope Scope) bool {
			return !slices.Contains(allowed, scope)
		}),
		GrantedScopes: allowed,
		Full:          appFull(app, granted, others),
	}, nil
}

func newWriteAccess(requested, allowed []Scope) bool {
	return slices.Contains(requested, logsWrite) && !slices.Contains(allowed, logsWrite)
}

// Decide answers an authorize request the user allowed or denied, checking it again with the app locked. Allowing
// connects the app with the requested scopes and issues a single-use code. recentLogin is whether the session's
// login is recent enough to allow logs:write.
func (s *Service) Decide(
	ctx postgres.TxContext,
	userID uuid.UUID,
	query, issuer string,
	answer Answer,
	recentLogin bool,
	at time.Time,
) (Decision, error) {
	values, clientID, err := authorizeClient(query)
	if err != nil {
		return Decision{}, err
	}
	app, found, err := s.repository.lockAuthorizeApp(ctx, clientID)
	if err != nil {
		return Decision{}, err
	}
	request, err := checkAuthorize(values, app, found, issuer)
	if err != nil {
		return Decision{}, err
	}

	decision := Decision{AppID: app.id, Scopes: request.scopes}
	switch {
	case request.failure != "":
		decision.Location = request.location(issuer, "error", request.failure)
		return decision, nil
	case !answer.Allow:
		decision.Denied, decision.Location = true, request.location(issuer, "error", "access_denied")
		return decision, nil
	}
	return s.connect(ctx, userID, app, request, issuer, answer, recentLogin, at)
}

// connect grants the app access and issues a code.
func (s *Service) connect(
	ctx postgres.TxContext,
	userID uuid.UUID,
	app authorizeApp,
	request authorizeRequest,
	issuer string,
	answer Answer,
	recentLogin bool,
	at time.Time,
) (Decision, error) {
	grantID, optedIn, err := s.allow(ctx, userID, app, request.scopes, answer, recentLogin, at)
	if err != nil {
		return Decision{}, err
	}
	lifetime := codeLifetime
	if request.redirectURI == issuer+codePagePath {
		lifetime = codePageCodeLifetime
	}
	code, err := randomText(32)
	if err != nil {
		return Decision{}, err
	}
	err = s.repository.insertAuthorizationCode(ctx, tokenHash(code), grantID, request, at.Add(lifetime))
	if err != nil {
		return Decision{}, err
	}
	return Decision{
		Location:              request.location(issuer, "code", code),
		AppID:                 app.id,
		GrantID:               &grantID,
		GrantedLogAttribution: optedIn,
		Scopes:                request.scopes,
	}, nil
}

// allow widens or replaces the user's grant to the app with scopes. It locks the user's grant before reading it, so a
// connection removed meanwhile cannot pass the recent-login and user-cap checks.
func (s *Service) allow(
	ctx postgres.TxContext,
	userID uuid.UUID,
	app authorizeApp,
	scopes []Scope,
	answer Answer,
	recentLogin bool,
	at time.Time,
) (uuid.UUID, bool, error) {
	if _, _, err := s.repository.lockGrant(ctx, userID, app.id); err != nil {
		return uuid.Nil, false, err
	}
	granted, others, err := s.repository.findConsent(ctx, app.id, userID)
	if err != nil {
		return uuid.Nil, false, err
	}
	newWrite := newWriteAccess(scopes, effectiveScopes(granted, app.scopes))
	if !recentLogin && newWrite {
		return uuid.Nil, false, errConsentNeedsRecentLogin
	}
	if appFull(app, granted, others) {
		return uuid.Nil, false, errAppFull
	}
	id, err := s.grant(ctx, userID, app.id, scopes, app.scopes, at)
	if err != nil || !newWrite || !app.published || !answer.AllowLogAttribution {
		return id, false, err
	}
	id, err = s.AllowLogAttribution(ctx, userID, app.id)
	return id, err == nil, err
}

func checkAuthorize(values url.Values, app authorizeApp, found bool, issuer string) (authorizeRequest, error) {
	if !found {
		return authorizeRequest{}, errUnknownClient
	}
	if !appActive(app.status) {
		return authorizeRequest{}, errAuthorizeAppNotActive
	}
	redirect, err := authorizeRedirect(values, app, issuer+codePagePath)
	if err != nil {
		return authorizeRequest{}, err
	}
	return parseAuthorize(values, redirect, app.scopes), nil
}

// appFull is whether connecting a user who has no grant yet would give an app Tadoku has not approved more than 25
// connected users.
func appFull(app authorizeApp, granted []Scope, others int) bool {
	return app.status != AppApproved{} && granted == nil && others >= maxUnreviewedUsers
}
