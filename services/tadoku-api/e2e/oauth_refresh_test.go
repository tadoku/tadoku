package e2e_test

import (
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"testing"
)

var issuedTokens = regexp.MustCompile(
	`"access_token":"(tdk_oat_[A-Za-z0-9_-]+)".*"refresh_token":"(tdk_ort_[A-Za-z0-9_-]+)"`,
)

// TestOAuthRefreshAndRevoke rotates refresh tokens and revokes grants through Oathkeeper in a branch tenant: plan
// rules 5, 12 and 14 at the token and revocation endpoints, and the token endpoint's rate limit.
func TestOAuthRefreshAndRevoke(t *testing.T) {
	g := startOAuthGateway(t)
	owner, user := g.user(true), g.user(true)
	ownerCookie, userCookie := g.signIn(owner), g.signIn(user)
	g.account("server app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Bot","scopes":["profile:read","logs:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	g.account("app without a secret", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"CLI","scopes":["profile:read"],"server":false,"redirect_uris":[]}`, 201)
	botID, bot := g.clientID("Bot")
	_, cli := g.clientID("CLI")
	setSecret(t, botID)
	basic := http.Header{"Authorization": {"Basic " + basicCredentials(bot, knownSecret)}}
	connect := func(scope string) (string, string) {
		t.Helper()
		code := g.authorizationCode(userCookie, bot, botRedirect, scope)
		return g.tokens("connect", basic, url.Values{"grant_type": {"authorization_code"}, "code": {code},
			"redirect_uri": {botRedirect}, "code_verifier": {rfc7636Verifier}})
	}
	refresh := func(token string, changes ...string) url.Values {
		return changed(url.Values{"grant_type": {"refresh_token"}, "refresh_token": {token}}, changes...)
	}
	me := func(name, access string, want int) {
		t.Helper()
		g.check(name, "GET", "/api/v1/me", "Bearer "+access, "", "", want, "")
	}

	access1, refresh1 := connect("profile:read logs:read")
	access2, refresh2 := g.tokens("rule 5: rotate", basic, refresh(refresh1))
	me("rule 5: rotation ends the previous access token", access1, 401)
	me("rule 5: the rotated access token works", access2, 200)
	access3, _ := g.tokens("rule 5: retry inside the grace window", basic, refresh(refresh1))
	me("rule 5: a retry supersedes the first rotation", access2, 401)
	me("rule 5: the retry's access token works", access3, 200)
	g.tokenBody("rule 5: reusing a superseded token", "", basic, refresh(refresh2).Encode(), 400,
		`"error":"invalid_grant"`)
	me("rule 5: reuse ends the grant", access3, 401)

	_, refresh4 := connect("profile:read logs:read")
	access4, _ := g.tokens("rule 5: rotate after a new consent", basic, refresh(refresh4))
	moveFirstUse(t, g, refresh4, 31)
	g.tokenBody("rule 5: reuse after the grace window", "", basic, refresh(refresh4).Encode(), 400,
		`"error":"invalid_grant"`)
	me("rule 5: late reuse ends the grant", access4, 401)

	_, refresh6 := connect("profile:read")
	g.tokens("rule 5: first use", basic, refresh(refresh6))
	moveFirstUse(t, g, refresh6, 20)
	g.tokens("rule 5: retry 20 seconds later", basic, refresh(refresh6))
	moveFirstUse(t, g, refresh6, 11)
	g.tokenBody("rule 5: a retry does not restart the grace window", "", basic, refresh(refresh6).Encode(), 400,
		`"error":"invalid_grant"`)

	_, refresh5 := connect("profile:read logs:read")
	g.tokenBody("rule 14: a wider scope", "", basic, refresh(refresh5, "scope=profile:read logs:write").Encode(),
		400, `"error":"invalid_scope"`)
	_, got := g.tokenBody("rule 14: a narrower scope", "", basic, refresh(refresh5, "scope=profile:read").Encode(),
		200, `"scope":"profile:read"`)
	match := issuedTokens.FindStringSubmatch(got)
	if match == nil {
		t.Fatalf("narrower refresh issued no tokens: %s", got)
	}
	narrowed := match[2]
	g.tokenBody("rule 14: no widening back", "", basic, refresh(narrowed, "scope=profile:read logs:read").Encode(),
		400, `"error":"invalid_scope"`)
	cliCode := g.authorizationCode(userCookie, cli, cliRedirect, "profile:read")
	cliAccess, cliRefresh := g.tokens("other app", nil, url.Values{"grant_type": {"authorization_code"},
		"code": {cliCode}, "redirect_uri": {cliRedirect}, "code_verifier": {rfc7636Verifier}, "client_id": {cli}})
	g.tokenBody("another app's refresh token", "", basic, refresh(cliRefresh).Encode(), 400,
		`"error":"invalid_grant"`)
	me("another app's refresh token is not used up", cliAccess, 200)
	g.tokenBody("no refresh_token", "", basic, refresh("", "refresh_token=").Encode(), 400,
		`"error":"invalid_request"`)
	_, expiring := connect("profile:read")
	if _, err := api.db.Pool.Exec(t.Context(), `update oauth_tokens
		set expires_at = now() - interval '1 second'
		where token_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, expiring); err != nil {
		t.Fatal(err)
	}
	g.tokenBody("refresh token unused for 90 days", "", basic, refresh(expiring).Encode(), 400,
		`"error":"invalid_grant"`)

	revokeAccess, revokeRefresh := connect("profile:read")
	revoke := func(name string, header http.Header, token string, want int, wantBody ...string) {
		t.Helper()
		g.revokeBody(name, header, url.Values{"token": {token}}.Encode(), want, wantBody...)
	}
	withoutSecret := url.Values{"token": {revokeRefresh}, "client_id": {bot}}
	g.revokeBody("rule 6: revoke without the secret", nil, withoutSecret.Encode(), 401, `"error":"invalid_client"`)
	revoke("rule 12: revoke the refresh token", basic, revokeRefresh, 200)
	me("rule 12: revoking ends the access token", revokeAccess, 401)
	revoke("rule 12: revoke again", basic, revokeRefresh, 200)
	revoke("rule 12: unknown token", basic, "tdk_ort_unknown", 200)
	revoke("rule 12: another app's token", basic, cliAccess, 200)
	me("rule 12: another app's token keeps working", cliAccess, 200)
	byAccess, _ := connect("profile:read")
	revoke("rule 12: revoke an access token", basic, byAccess, 200)
	me("rule 12: revoking an access token ends it", byAccess, 401)
	g.revokeBody("no token", basic, "", 400, `"error":"invalid_request"`)

	var reuses, revocations int
	err := api.db.Pool.QueryRow(t.Context(), `select
			count(*) filter (where metadata->>'source' = 'refresh_token_reuse'),
			count(*) filter (where metadata->>'source' = 'revocation_endpoint')
		from moderation_audit_log
		where tenant = $1
			and action = 'revoke_oauth_grant'`, g.key.String()).Scan(&reuses, &revocations)
	if err != nil || reuses != 3 || revocations != 2 {
		t.Errorf("audited reuses=%d revocations=%d err=%v, want 3 and 2", reuses, revocations, err)
	}
}

// TestOAuthTokenRateLimit spends an app's 30 token requests a minute from one address.
func TestOAuthTokenRateLimit(t *testing.T) {
	g := startOAuthGateway(t)
	owner := g.user(true)
	g.account("app without a secret", "POST", "/api/internal/identity/oauth/apps", g.signIn(owner),
		`{"name":"CLI","scopes":["profile:read"],"server":false,"redirect_uris":[]}`, 201)
	_, cli := g.clientID("CLI")
	form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {"tdk_ort_unknown"}, "client_id": {cli}}
	for i := range 30 {
		g.tokenBody(fmt.Sprintf("request %d", i+1), "", nil, form.Encode(), 400, `"error":"invalid_grant"`)
	}
	response, _ := g.tokenBody("request 31", "", nil, form.Encode(), 429, `"error":"temporarily_unavailable"`)
	if response.Header.Get("Retry-After") == "" {
		t.Error("rate limited token request has no Retry-After")
	}
}

// authorizationCode allows an authorize request for scope as the signed-in user and returns its code.
func (g *oauthGateway) authorizationCode(cookie, clientID, redirect, scope string) string {
	g.t.Helper()
	body := fmt.Sprintf(`{"query":%q,"allow":true}`, authorizeQuery(clientID, redirect, scope))
	_, got := g.account("allow", "POST", authorization, cookie, body, 200)
	match := issuedCode.FindStringSubmatch(got)
	if match == nil {
		g.t.Fatalf("allow issued no code: %s", got)
	}
	return match[1]
}

// tokens sends a token request that must succeed and returns its access and refresh tokens.
func (g *oauthGateway) tokens(name string, header http.Header, form url.Values) (string, string) {
	g.t.Helper()
	_, got := g.tokenBody(name, "", header, form.Encode(), 200)
	match := issuedTokens.FindStringSubmatch(got)
	if match == nil {
		g.t.Fatalf("%s: no tokens in %s", name, got)
	}
	return match[1], match[2]
}

// revokeBody posts body to the revocation endpoint through Oathkeeper at the account host and checks that the
// response is no-store.
func (g *oauthGateway) revokeBody(name string, header http.Header, body string, want int, wantBody ...string) {
	g.t.Helper()
	g.protocolRequest(name, "/oauth/revoke", header, body, want, wantBody...)
}

// moveFirstUse moves a used refresh token's first use seconds back.
func moveFirstUse(t *testing.T, g *oauthGateway, refresh string, seconds int) {
	t.Helper()
	_, err := api.db.Pool.Exec(t.Context(), `update oauth_tokens
		set used_at = used_at - make_interval(secs => $3)
		where tenant = $1
			and token_hash = encode(sha256(convert_to($2, 'UTF8')), 'hex')
			and used_at is not null`, g.key.String(), refresh, seconds)
	if err != nil {
		t.Fatal(err)
	}
}
