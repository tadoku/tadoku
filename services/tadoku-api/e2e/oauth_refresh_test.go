package e2e_test

import (
	"context"
	"fmt"
	"net/http"
	"net/url"
	"regexp"
	"strconv"
	"testing"
	"time"

	"golang.org/x/oauth2"
)

var issuedTokens = regexp.MustCompile(
	`"access_token":"(tdk_oat_[A-Za-z0-9_-]+)".*"refresh_token":"(tdk_ort_[A-Za-z0-9_-]+)"`,
)

// TestOAuthRefreshAndRevoke rotates refresh tokens and revokes grants through Oathkeeper in a branch tenant:
// threat-model rules 5, 6, 12, 13 and 14 at the token and revocation endpoints.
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
	basicFor := func(clientID string) http.Header {
		return http.Header{"Authorization": {"Basic " + basicCredentials(clientID, knownSecret)}}
	}
	basic := basicFor(bot)
	connect := func(clientID, scope string) (string, string) {
		t.Helper()
		code := g.authorizationCode(userCookie, clientID, botRedirect, scope)
		return g.tokens("connect", basicFor(clientID), url.Values{"grant_type": {"authorization_code"}, "code": {code},
			"redirect_uri": {botRedirect}, "code_verifier": {rfc7636Verifier}})
	}
	refresh := func(token string, changes ...string) url.Values {
		return changed(url.Values{"grant_type": {"refresh_token"}, "refresh_token": {token}}, changes...)
	}
	me := func(name, access string, want int) {
		t.Helper()
		g.check(name, "GET", "/api/v1/me", "Bearer "+access, "", "", want, "")
	}

	access1, refresh1 := connect(bot, "profile:read logs:read")
	access2, refresh2 := g.tokens("rule 5: rotate", basic, refresh(refresh1))
	me("rule 5: rotation ends the previous access token", access1, 401)
	me("rule 5: the rotated access token works", access2, 200)
	access3, _ := g.tokens("rule 5: retry inside the grace window", basic, refresh(refresh1))
	me("rule 5: a retry supersedes the first rotation", access2, 401)
	me("rule 5: the retry's access token works", access3, 200)
	g.tokenBody("rule 5: reusing a superseded token", "", basic, refresh(refresh2).Encode(), 400,
		`"error":"invalid_grant"`)
	me("rule 5: reuse ends the grant", access3, 401)

	_, refresh4 := connect(bot, "profile:read logs:read")
	access4, _ := g.tokens("rule 5: rotate after a new consent", basic, refresh(refresh4))
	moveFirstUse(t, g, refresh4, 31)
	g.tokenBody("rule 5: reuse after the grace window", "", basic, refresh(refresh4).Encode(), 400,
		`"error":"invalid_grant"`)
	me("rule 5: late reuse ends the grant", access4, 401)

	_, refresh6 := connect(bot, "profile:read")
	g.tokens("rule 5: first use", basic, refresh(refresh6))
	moveFirstUse(t, g, refresh6, 20)
	g.tokens("rule 5: retry 20 seconds later", basic, refresh(refresh6))
	moveFirstUse(t, g, refresh6, 11)
	g.tokenBody("rule 5: a retry does not restart the grace window", "", basic, refresh(refresh6).Encode(), 400,
		`"error":"invalid_grant"`)

	_, refresh5 := connect(bot, "profile:read logs:read")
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
	_, expiring := connect(bot, "profile:read")
	if _, err := api.db.Pool.Exec(t.Context(), `update oauth_tokens
		set expires_at = now() - interval '1 second'
		where token_hash = encode(sha256(convert_to($1, 'UTF8')), 'hex')`, expiring); err != nil {
		t.Fatal(err)
	}
	g.tokenBody("refresh token unused for 90 days", "", basic, refresh(expiring).Encode(), 400,
		`"error":"invalid_grant"`)

	g.account("revocation app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Revoker","scopes":["profile:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	revokerID, revoker := g.clientID("Revoker")
	setSecret(t, revokerID)
	revokeBasic := basicFor(revoker)
	revokeAccess, revokeRefresh := connect(revoker, "profile:read")
	revoke := func(name, token string) {
		t.Helper()
		g.revokeBody(name, revokeBasic, url.Values{"token": {token}}.Encode(), 200)
	}
	withoutSecret := url.Values{"token": {revokeRefresh}, "client_id": {revoker}}
	g.revokeBody("rule 6: revoke without the secret", nil, withoutSecret.Encode(), 401, `"error":"invalid_client"`)
	revoke("rule 12: revoke the refresh token", revokeRefresh)
	me("rule 12: revoking ends the access token", revokeAccess, 401)
	revoke("rule 12: revoke again", revokeRefresh)
	revoke("rule 12: unknown token", "tdk_ort_unknown")
	revoke("rule 12: another app's token", cliAccess)
	me("rule 12: another app's token keeps working", cliAccess, 200)
	byAccess, _ := connect(revoker, "profile:read")
	revoke("rule 12: revoke an access token", byAccess)
	me("rule 12: revoking an access token ends it", byAccess, 401)
	rotatedAccess, rotatedRefresh := connect(revoker, "profile:read")
	currentAccess, _ := g.tokens("rotate before revoking", revokeBasic, refresh(rotatedRefresh))
	revoke("rule 12: revoke an access token a rotation already ended", rotatedAccess)
	me("rule 12: revoking a rotated token ends the grant", currentAccess, 401)
	g.revokeBody("no token", revokeBasic, "", 400, `"error":"invalid_request"`)

	var reuses, revocations int
	err := api.db.Pool.QueryRow(t.Context(), `select
			count(*) filter (where metadata->>'source' = 'refresh_token_reuse'),
			count(*) filter (where metadata->>'source' = 'revocation_endpoint')
		from moderation_audit_log
		where tenant = $1
			and action = 'revoke_oauth_grant'`, g.key.String()).Scan(&reuses, &revocations)
	if err != nil || reuses != 3 || revocations != 3 {
		t.Errorf("audited reuses=%d revocations=%d err=%v, want 3 and 3", reuses, revocations, err)
	}
}

// TestOAuthGrantEndedDuringLock deletes a grant while a token, refresh or revocation request waits for its lock,
// after the request has found the grant: the token endpoint answers invalid_grant and revocation answers 200.
func TestOAuthGrantEndedDuringLock(t *testing.T) {
	g := startOAuthGateway(t)
	owner, user := g.user(true), g.user(true)
	ownerCookie, userCookie := g.signIn(owner), g.signIn(user)
	g.account("server app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Bot","scopes":["profile:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	botID, bot := g.clientID("Bot")
	setSecret(t, botID)
	basic := http.Header{"Authorization": {"Basic " + basicCredentials(bot, knownSecret)}}
	exchange := func(code string) url.Values {
		return url.Values{"grant_type": {"authorization_code"}, "code": {code}, "redirect_uri": {botRedirect},
			"code_verifier": {rfc7636Verifier}}
	}

	code := g.authorizationCode(userCookie, bot, botRedirect, "profile:read")
	whileGrantDeleted(t, g, botID, func() {
		g.tokenBody("code exchange", "", basic, exchange(code).Encode(), 400, `"error":"invalid_grant"`)
	})
	_, refresh := g.tokens("connect", basic, exchange(g.authorizationCode(userCookie, bot, botRedirect,
		"profile:read")))
	whileGrantDeleted(t, g, botID, func() {
		form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {refresh}}
		g.tokenBody("refresh", "", basic, form.Encode(), 400, `"error":"invalid_grant"`)
	})
	access, _ := g.tokens("connect", basic, exchange(g.authorizationCode(userCookie, bot, botRedirect,
		"profile:read")))
	whileGrantDeleted(t, g, botID, func() {
		g.revokeBody("revocation", basic, url.Values{"token": {access}}.Encode(), 200)
	})
}

// whileGrantDeleted locks the app's active grant, runs send, waits until a request queues for that lock, then
// deletes the grant and commits, and waits for send to finish.
func whileGrantDeleted(t *testing.T, g *oauthGateway, appID string, send func()) {
	t.Helper()
	tx, err := api.db.Pool.Begin(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = tx.Rollback(context.Background()) }()
	var grantID string
	err = tx.QueryRow(t.Context(), `select id
		from oauth_grants
		where tenant = $1
			and app_id = $2
			and state = 'active'
		for update`, g.key.String(), appID).Scan(&grantID)
	if err != nil {
		t.Fatal(err)
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		send()
	}()
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		var waiting bool
		err := api.db.Pool.QueryRow(t.Context(), `select exists (
				select 1
				from pg_stat_activity
				where wait_event_type = 'Lock'
					and query like '%LockGrantByID%'
			)`).Scan(&waiting)
		if err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("no request waited for the grant lock")
		}
	}
	if _, err := tx.Exec(t.Context(), "delete from oauth_grants where id = $1", grantID); err != nil {
		t.Fatal(err)
	}
	if err := tx.Commit(t.Context()); err != nil {
		t.Fatal(err)
	}
	<-done
}

// TestOAuthDevicePollRateLimit exhausts a server app's polls while another user refreshes and disconnects.
func TestOAuthDevicePollRateLimit(t *testing.T) {
	g := startOAuthGateway(t)
	g.account("server app", "POST", "/api/internal/identity/oauth/apps", g.signIn(g.user(true)),
		`{"name":"Bot","scopes":["profile:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	botID, bot := g.clientID("Bot")
	setSecret(t, botID)
	basic := http.Header{"Authorization": {"Basic " + basicCredentials(bot, knownSecret)}}
	ctx := context.WithValue(t.Context(), oauth2.HTTPClient, &http.Client{
		Timeout: 3 * time.Second, Transport: branchTransport{g.proxyURL},
	})
	config := oauth2.Config{
		ClientID: bot, ClientSecret: knownSecret, RedirectURL: botRedirect,
		Endpoint: oauth2.Endpoint{TokenURL: gatewayIssuer + "/oauth/token", AuthStyle: oauth2.AuthStyleInHeader},
	}
	code := g.authorizationCode(g.signIn(g.user(true)), bot, botRedirect, "profile:read")
	token, err := config.Exchange(ctx, code, oauth2.VerifierOption(rfc7636Verifier))
	if err != nil {
		t.Fatal(err)
	}

	poll := url.Values{"grant_type": {"urn:ietf:params:oauth:grant-type:device_code"}}
	for i := range 30 {
		poll.Set("device_code", fmt.Sprintf("unknown-%d", i))
		g.tokenBody(fmt.Sprintf("poll %d", i+1), "", basic, poll.Encode(), 400, `"error":"invalid_grant"`)
	}
	response, _ := g.tokenBody("poll 31", "", basic, poll.Encode(), 429, `"error":"temporarily_unavailable"`)
	if seconds, err := strconv.Atoi(response.Header.Get("Retry-After")); err != nil || seconds < 1 || seconds > 60 {
		t.Errorf("poll Retry-After=%q, want 1 to 60 seconds", response.Header.Get("Retry-After"))
	}
	token.Expiry = time.Now().Add(-time.Minute)
	rotated, err := config.TokenSource(ctx, token).Token()
	if err != nil || rotated.RefreshToken == token.RefreshToken {
		t.Fatalf("refresh after poll limit did not rotate the token: %v", err)
	}
	g.revokeBody("revoke after poll limit", basic, url.Values{"token": {rotated.RefreshToken}}.Encode(), 200)
	g.check("revocation ended access", "GET", "/api/v1/me", "Bearer "+rotated.AccessToken, "", "", 401, "")
}

// TestOAuthTokenRateLimit exhausts the shared budget without blocking device polls.
func TestOAuthTokenRateLimit(t *testing.T) {
	g := startOAuthGateway(t)
	owner := g.user(true)
	g.account("app without a secret", "POST", "/api/internal/identity/oauth/apps", g.signIn(owner),
		`{"name":"CLI","scopes":["profile:read"],"server":false,"redirect_uris":[]}`, 201)
	_, cli := g.clientID("CLI")
	ctx := context.WithValue(t.Context(), oauth2.HTTPClient, &http.Client{
		Timeout: 3 * time.Second, Transport: branchTransport{g.proxyURL},
	})
	config := oauth2.Config{
		ClientID: cli, Scopes: []string{"profile:read"},
		Endpoint: oauth2.Endpoint{DeviceAuthURL: gatewayIssuer + "/oauth/device_authorization"},
	}
	device, err := config.DeviceAuth(ctx)
	if err != nil {
		t.Fatal(err)
	}
	form := url.Values{"grant_type": {"refresh_token"}, "refresh_token": {"tdk_ort_unknown"}, "client_id": {cli}}
	for i := 2; i <= 30; i++ {
		g.tokenBody(fmt.Sprintf("request %d", i), "", nil, form.Encode(), 400, `"error":"invalid_grant"`)
	}
	response, _ := g.tokenBody("request 31", "", nil, form.Encode(), 429, `"error":"temporarily_unavailable"`)
	if response.Header.Get("Retry-After") == "" {
		t.Error("rate limited token request has no Retry-After")
	}
	g.revokeBody("rule 13: revocation over the same limit", nil, url.Values{"token": {"tdk_ort_unknown"},
		"client_id": {cli}}.Encode(), 429, `"error":"temporarily_unavailable"`)
	start := url.Values{"client_id": {cli}, "scope": {"profile:read"}}
	g.protocolRequest("device authorization over the same limit", "/oauth/device_authorization", nil, start.Encode(),
		429, `"error":"temporarily_unavailable"`)
	poll := url.Values{"grant_type": {"authorization_code"}, "client_id": {cli}, "device_code": {device.DeviceCode}}
	g.tokenBody("a device_code field does not turn an exchange into a poll", "", nil, poll.Encode(),
		429, `"error":"temporarily_unavailable"`)
	poll.Set("grant_type", "urn:ietf:params:oauth:grant-type:device_code")
	g.tokenBody("poll after token limit", "", nil, poll.Encode(), 400, `"error":"authorization_pending"`)
}

// authorizationCode allows an authorize request for scope as the signed-in user and returns its code.
func (g *oauthGateway) authorizationCode(cookie, clientID, redirect, scope string) string {
	g.t.Helper()
	return g.allow(cookie, authorizeQuery(clientID, redirect, scope))
}

// allow approves an authorize request's query string as the signed-in user and returns the code it issued.
func (g *oauthGateway) allow(cookie, query string) string {
	g.t.Helper()
	body := fmt.Sprintf(`{"query":%q,"allow":true}`, query)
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
