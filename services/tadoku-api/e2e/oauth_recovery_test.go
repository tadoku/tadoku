package e2e_test

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"
)

// TestOAuthRecoveryEndsGrants completes a password recovery through Oathkeeper for a user with a live grant: the
// grant's access token stops working, its refresh token is invalid_grant, Connected apps no longer lists it and the
// revocation is audited with source password_recovery.
func TestOAuthRecoveryEndsGrants(t *testing.T) {
	g := startOAuthGateway(t)
	owner, user := g.user(true), g.user(true)
	ownerCookie, userCookie := g.signIn(owner), g.signIn(user)
	g.account("server app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Bot","scopes":["profile:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	botID, bot := g.clientID("Bot")
	setSecret(t, botID)
	basic := http.Header{"Authorization": {"Basic " + basicCredentials(bot, knownSecret)}}
	code := g.authorizationCode(userCookie, bot, botRedirect, "profile:read")
	access, refresh := g.tokens("connect", basic, url.Values{"grant_type": {"authorization_code"}, "code": {code},
		"redirect_uri": {botRedirect}, "code_verifier": {rfc7636Verifier}})
	g.check("access token before recovery", "GET", "/api/v1/me", "Bearer "+access, "", "", 200, "")
	connections := "/api/internal/identity/oauth/connections"
	g.account("connection before recovery", "GET", connections, userCookie, "", 200, `"app_name":"Bot"`)

	raw := base64.RawURLEncoding.EncodeToString([]byte(strings.Repeat("r", 32)))
	digest := sha256.Sum256([]byte(raw))
	_, err := api.db.Pool.Exec(t.Context(), `insert into recovery_tokens
		(tenant, token_hash, user_id, expires_at)
		values ($1, $2, $3, $4)`, g.key.String(), hex.EncodeToString(digest[:]), user, time.Now().Add(time.Hour))
	if err != nil {
		t.Fatal(err)
	}
	client := *g.client
	client.CheckRedirect = func(*http.Request, []*http.Request) error { return http.ErrUseLastResponse }
	request, err := http.NewRequestWithContext(t.Context(), "GET",
		g.proxyURL+"/api/internal/identity/recovery/"+raw, nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Host = "tadoku.lab"
	request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	_ = response.Body.Close()
	cookies := response.Cookies()
	if response.StatusCode != http.StatusSeeOther || len(cookies) != 1 {
		t.Fatalf("recovery status=%d cookies=%d, want 303 with a session", response.StatusCode, len(cookies))
	}
	recovered := cookies[0].Name + "=" + cookies[0].Value

	g.check("recovery ends the access token", "GET", "/api/v1/me", "Bearer "+access, "", "", 401, "")
	g.tokenBody("recovery ends the refresh token", "", basic,
		url.Values{"grant_type": {"refresh_token"}, "refresh_token": {refresh}}.Encode(), 400,
		`"error":"invalid_grant"`)
	g.account("recovery ends the connection", "GET", connections, recovered, "", 200, `{"connections":[]}`)

	var audited int
	err = api.db.Pool.QueryRow(t.Context(), `select count(*)
		from moderation_audit_log
		where tenant = $1
			and action = 'revoke_oauth_grant'
			and metadata->>'source' = 'password_recovery'
			and metadata->>'app_id' = $2`, g.key.String(), botID).Scan(&audited)
	if err != nil || audited != 1 {
		t.Errorf("audited password recoveries=%d err=%v, want 1", audited, err)
	}
}
