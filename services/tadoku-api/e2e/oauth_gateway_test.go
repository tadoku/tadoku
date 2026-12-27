package e2e_test

import (
	"errors"
	"net/http"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v4"
	valkeygo "github.com/valkey-io/valkey-go"
)

// TestOAuthGatewayRefusals runs development access tokens through Oathkeeper's dev-base bearer rule into /api/v1.
// Oathkeeper never routes a token to /api/internal, so the test also replays the JWT it signed for one directly to an
// internal route, which the API must refuse. Oathkeeper logs the URL of a refused request, so the token-in-query case
// escapes the token's first underscore: it still decodes to the live token, and the gateway's log check keeps proving
// that no Authorization header is logged.
func TestOAuthGatewayRefusals(t *testing.T) {
	g := startOAuthGateway(t)
	reader, banned, flagOff := g.user(true), g.user(true), g.user(false)
	g.relate("banned", banned)

	profileToken := g.issue(reader, "profile:read")
	logsToken := g.issue(reader, "logs:read")
	revokedToken := g.issue(reader, "profile:read")
	limitedToken := g.issue(reader, "profile:read")
	appLimitedToken := g.issue(reader, "profile:read")
	bannedToken := g.issue(banned, "profile:read")
	flagOffToken := g.issue(flagOff, "profile:read")
	expiredToken := g.issue(reader, "profile:read")
	narrowedToken := g.issue(reader, "profile:read")
	suspendedToken := g.issue(reader, "profile:read")
	suspendedNarrowedToken := g.issue(reader, "logs:read", "profile:read")
	g.revoke(revokedToken)
	_, err := api.db.Pool.Exec(t.Context(), `update oauth_tokens
		set expires_at = now() - interval '1 second'
		where id = $1`, expiredToken.ID)
	if err != nil {
		t.Fatal(err)
	}
	_, err = api.db.Pool.Exec(t.Context(), `update oauth_apps
		set scopes = '{logs:read}'
		where id = $1`, narrowedToken.AppID)
	if err != nil {
		t.Fatal(err)
	}
	_, err = api.db.Pool.Exec(t.Context(), `update oauth_apps
		set status = 'suspended', status_reason = 'spam', status_changed_at = now()
		where id = $1`, suspendedToken.AppID)
	if err != nil {
		t.Fatal(err)
	}
	_, err = api.db.Pool.Exec(t.Context(), `update oauth_apps
		set scopes = '{logs:read}', status = 'suspended', status_reason = 'spam', status_changed_at = now()
		where id = $1`, suspendedNarrowedToken.AppID)
	if err != nil {
		t.Fatal(err)
	}

	check := func(name, path, authorization, cookie string, want int, wantBody string) *http.Response {
		t.Helper()
		response, _ := g.check(name, "GET", path, authorization, cookie, "", want, wantBody)
		return response
	}

	check("token with its scope", "/api/v1/me", bearer(profileToken), "", 200,
		`{"display_name":"Token Reader","id":"`+reader.String()+`"}`)
	scope := check("token without the scope", "/api/v1/me", bearer(logsToken), "", 403, `"insufficient_scope"`)
	if got := scope.Header.Get("WWW-Authenticate"); got != `Bearer error="insufficient_scope"` {
		t.Errorf("insufficient scope WWW-Authenticate=%q", got)
	}
	unknown := check("unknown token", "/api/v1/me", "Bearer tdk_oat_unknown", "", 401, "")
	if got := unknown.Header.Get("WWW-Authenticate"); got != "Bearer" {
		t.Errorf("unknown token WWW-Authenticate=%q, want Bearer", got)
	}
	check("revoked token", "/api/v1/me", bearer(revokedToken), "", 401, "")
	check("expired token", "/api/v1/me", bearer(expiredToken), "", 401, "")
	check("token of a suspended app", "/api/v1/me", bearer(suspendedToken), "", 403, `"app_suspended"`)
	g.signed.Store("")
	check("narrowed token of a suspended app", "/api/v1/me", bearer(suspendedNarrowedToken), "", 403,
		`"app_suspended"`)
	if got := signedScopes(t, g); !slices.Equal(got, []string{"logs:read"}) {
		t.Errorf("JWT for a suspended app's token carries scopes %v, want only the app's [logs:read]", got)
	}
	check("scope the app no longer allows", "/api/v1/me", bearer(narrowedToken), "", 403, `"insufficient_scope"`)
	check("token in the query", "/api/v1/me?access_token="+strings.Replace(profileToken.Secret, "_", "%5F", 1),
		"", "", 401, "")
	form, err := http.NewRequestWithContext(t.Context(), "POST", g.proxyURL+"/api/v1/logs",
		strings.NewReader("access_token="+logsToken.Secret))
	if err != nil {
		t.Fatal(err)
	}
	form.Host = "tadoku.lab"
	form.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	form.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	posted, err := g.client.Do(form)
	if err != nil {
		t.Fatal(err)
	}
	posted.Body.Close()
	if posted.StatusCode != http.StatusUnauthorized {
		t.Errorf("rule 4: token in a form body: status=%d, want 401", posted.StatusCode)
	}
	check("cookie on v1", "/api/v1/me", "", g.cookie, 401, "")
	check("cookie beside a foreign bearer on v1", "/api/v1/me", "Bearer tdk_at_other", g.cookie, 401, "")
	g.do("GET", "/api/v1/me", bearer(profileToken), "", "")
	replay, err := http.NewRequestWithContext(t.Context(), "GET", g.backendURL+"/authz/current-user/role", nil)
	if err != nil {
		t.Fatal(err)
	}
	replay.Header.Set("Authorization", g.signed.Load().(string))
	replayed, err := g.client.Do(replay)
	if err != nil {
		t.Fatal(err)
	}
	replayed.Body.Close()
	if replayed.StatusCode != http.StatusUnauthorized {
		t.Errorf("token JWT on an internal route: status=%d, want 401", replayed.StatusCode)
	}
	check("token on internal", "/api/internal/authz/current-user/role", bearer(profileToken), "", 401, "")
	check("token with an unrelated cookie stays guest on internal", "/api/internal/authz/current-user/role",
		bearer(profileToken), "analytics=unrelated", 200, `{"role":"guest"}`)
	check("banned user's token", "/api/v1/me", bearer(bannedToken), "", 403, "")
	check("flag off for the token's user", "/api/v1/me", bearer(flagOffToken), "", 404, `"not_found"`)
	check("flag off, before a malformed parameter is read", "/api/v1/logs/not-a-uuid", bearer(flagOffToken), "", 404,
		`"not_found"`)
	check("scope, before a malformed parameter is read", "/api/v1/logs/not-a-uuid", bearer(profileToken), "", 403,
		`"insufficient_scope"`)

	for range 60 {
		check("token within its limit", "/api/v1/me", bearer(limitedToken), "", 200, "")
	}
	limited := check("token over 60 a minute", "/api/v1/me", bearer(limitedToken), "", 429, `"rate_limited"`)
	if seconds, err := strconv.Atoi(limited.Header.Get("Retry-After")); err != nil || seconds < 1 || seconds > 60 {
		t.Errorf("token limit Retry-After=%q, want 1 to 60 seconds", limited.Header.Get("Retry-After"))
	}
	check("limit, before a malformed parameter is read", "/api/v1/logs/not-a-uuid", bearer(limitedToken), "", 429,
		`"rate_limited"`)

	appKey := "tenant:" + g.key.String() + ":oauth:app:" + appLimitedToken.AppID.String()
	err = leaderboardValkey.client.Do(t.Context(),
		leaderboardValkey.client.B().Set().Key(appKey).Value("600").Px(time.Minute).Build()).Error()
	if err != nil {
		t.Fatal(err)
	}
	check("app over 600 a minute", "/api/v1/me", bearer(appLimitedToken), "", 429, `"rate_limited"`)

	banUnknownToken := g.issue(reader, "profile:read")
	tokenBudget := "tenant:" + g.key.String() + ":oauth:token:" + banUnknownToken.ID.String()
	closedPermissions := openClosedPool(t, api.db.AppPool.Config().ConnString())
	g.route(withPermissionsPool(closedPermissions))
	check("ban check unavailable", "/api/v1/me", bearer(banUnknownToken), "", 503, "")
	count, err := leaderboardValkey.client.Do(t.Context(),
		leaderboardValkey.client.B().Get().Key(tokenBudget).Build()).ToString()
	if !errors.Is(err, valkeygo.Nil) {
		t.Errorf("ban-unknown refusal charged the token budget: count=%q err=%v", count, err)
	}
	g.route()

	closed, err := newClosedLeaderboardValkeyClient()
	if err != nil {
		t.Fatal(err)
	}
	g.route(withIdentityValkey(closed))
	check("rate limits unavailable", "/api/v1/me", bearer(profileToken), "", 503, "")
}

// signedScopes reads the OAuth scopes in the JWT Oathkeeper signed for the last /api/v1 request.
func signedScopes(t *testing.T, g *oauthGateway) []string {
	t.Helper()
	var claims struct {
		jwt.RegisteredClaims
		OAuth struct {
			Scopes []string `json:"scopes"`
		} `json:"oauth"`
	}
	signed, _ := g.signed.Load().(string)
	if _, _, err := jwt.NewParser().ParseUnverified(strings.TrimPrefix(signed, "Bearer "), &claims); err != nil {
		t.Fatal(err)
	}
	return claims.OAuth.Scopes
}

func TestOAuthTokenCallbackGolden(t *testing.T) {
	for _, test := range []struct {
		description []string
		want        int
	}{
		{description: []string{"missing", "credential"}, want: http.StatusUnauthorized},
		{description: []string{"unknown", "token"}, want: http.StatusOK},
	} {
		name := APITestName("OauthProxyTokenCheck", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runCase(t, api, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
