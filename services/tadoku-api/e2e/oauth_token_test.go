package e2e_test

import (
	"encoding/base64"
	"io"
	"net/http"
	"net/url"
	"regexp"
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

const (
	rfc7636Verifier = "dBjftJeZ4CVP-mB92K27uhbUJU1p1r_wW1gFWFOEjXk"
	knownSecret     = "tdk_secret_known"
	botRedirect     = "https://bot.example/cb"
	cliRedirect     = "http://127.0.0.1:53682/cb"
)

var issuedCode = regexp.MustCompile(`code=([A-Za-z0-9_-]+)`)

// TestOAuthTokenExchange redeems authorization codes at the token endpoint through Oathkeeper in a branch tenant:
// threat-model rules 1, 3, 6 and 13, and the oauth-apps flag of the app's owner.
func TestOAuthTokenExchange(t *testing.T) {
	g := startOAuthGateway(t)
	owner, user, flagOff := g.user(true), g.user(true), g.user(false)
	ownerCookie, userCookie := g.signIn(owner), g.signIn(user)
	g.account("server app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Bot","scopes":["profile:read","logs:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	g.account("app without a secret", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"CLI","scopes":["profile:read"],"server":false,"redirect_uris":[]}`, 201)
	g.account("hidden owner's app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Hidden","scopes":["profile:read"],"server":false,"redirect_uris":[]}`, 201)
	botID, bot := g.clientID("Bot")
	_, cli := g.clientID("CLI")
	hiddenID, hidden := g.clientID("Hidden")
	setSecret(t, botID)
	if _, err := api.db.Pool.Exec(t.Context(), "update oauth_apps set owner_user_id = $2 where id = $1", hiddenID,
		flagOff); err != nil {
		t.Fatal(err)
	}

	code := func(clientID, redirect string) string {
		t.Helper()
		return g.authorizationCode(userCookie, clientID, redirect, "profile:read")
	}
	exchange := func(code, redirect string, changes ...string) url.Values {
		return changed(url.Values{
			"grant_type":    {"authorization_code"},
			"code":          {code},
			"redirect_uri":  {redirect},
			"code_verifier": {rfc7636Verifier},
		}, changes...)
	}
	basic := "Basic " + basicCredentials(bot, knownSecret)
	failed := func(name, auth string, form url.Values, want int, wantError string) {
		t.Helper()
		g.token(name, "", auth, form, want, `"error":"`+wantError+`"`)
	}

	botCode := code(bot, botRedirect)
	failed("rule 6: no secret", "", exchange(botCode, botRedirect, "client_id="+bot), 401, "invalid_client")
	response := g.token("rule 6: wrong secret", "", "Basic "+basicCredentials(bot, "tdk_secret_wrong"),
		exchange(botCode, botRedirect), 401, `"error":"invalid_client"`)
	if !strings.HasPrefix(response.Header.Get("WWW-Authenticate"), "Basic") {
		t.Errorf("rule 6: wrong Basic secret got WWW-Authenticate %q", response.Header.Get("WWW-Authenticate"))
	}
	response = g.token("rule 6: wrong secret, lowercase scheme", "", "basic "+basicCredentials(bot, "tdk_secret_wrong"),
		exchange(botCode, botRedirect), 401, `"error":"invalid_client"`)
	if !strings.HasPrefix(response.Header.Get("WWW-Authenticate"), "Basic") {
		t.Errorf("rule 6: lowercase basic scheme got WWW-Authenticate %q", response.Header.Get("WWW-Authenticate"))
	}
	failed("rule 6: Basic and form secret", basic, exchange(botCode, botRedirect, "client_secret="+knownSecret), 400,
		"invalid_request")
	failed("rule 6: form client_id names another app", basic, exchange(botCode, botRedirect, "client_id="+cli), 401,
		"invalid_client")
	g.tokenBody("spoofed X-Client-Authorization is replaced", "", http.Header{"X-Client-Authorization": {basic}},
		exchange(botCode, botRedirect, "client_id="+bot).Encode(), 401, `"error":"invalid_client"`)
	clientHeaderIgnored(t, g, basic, exchange("x", botRedirect))
	failed("rule 1: no verifier", basic, exchange(botCode, botRedirect, "code_verifier="), 400, "invalid_request")
	failed("rule 1: wrong verifier", basic, exchange(botCode, botRedirect, "code_verifier="+strings.Repeat("a", 43)),
		400, "invalid_grant")
	failed("rule 3: another redirect", basic, exchange(botCode, botRedirect+"/"), 400, "invalid_grant")
	failed("rule 13: no grant_type", basic, exchange(botCode, botRedirect, "grant_type="), 400, "invalid_request")
	failed("rule 13: password grant", basic, exchange(botCode, botRedirect, "grant_type=password"), 400,
		"unsupported_grant_type")
	failed("rule 13: repeated parameter", basic, exchange(botCode, botRedirect, "+code="+botCode), 400,
		"invalid_request")
	g.token("rule 13: parameter in the query", "?code="+botCode, basic, exchange(botCode, botRedirect), 400,
		`"error":"invalid_request"`)

	tokens := []string{`"token_type":"Bearer"`, `"expires_in":3600`, `"scope":"profile:read"`,
		`"access_token":"tdk_oat_`, `"refresh_token":"tdk_ort_`}
	basicHeader := http.Header{"Authorization": {basic}}
	_, issued := g.tokenBody("Basic", "", basicHeader, exchange(botCode, botRedirect).Encode(), 200, tokens...)
	access := "Bearer " + regexp.MustCompile(`tdk_oat_[A-Za-z0-9_-]+`).FindString(issued)
	g.check("issued access token", "GET", "/api/v1/me", access, "", "", 200, `"display_name":"Token Reader"`)
	failed("rule 3: replay", basic, exchange(botCode, botRedirect), 400, "invalid_grant")
	g.check("rule 3: replay revokes the first token", "GET", "/api/v1/me", access, "", "", 401, "")

	g.token("client_secret_post", "", "", exchange(code(bot, botRedirect), botRedirect, "client_id="+bot,
		"client_secret="+knownSecret), 200, tokens...)
	wider := g.authorizationCode(userCookie, bot, botRedirect, "profile:read logs:read")
	g.token("more access for a connected app", "", basic, exchange(wider, botRedirect), 200,
		`"scope":"logs:read profile:read"`)
	g.token("app without a secret", "", "", exchange(code(cli, cliRedirect), cliRedirect, "client_id="+cli), 200,
		tokens...)
	failed("rule 6: secret for an app without one", "", exchange(code(cli, cliRedirect), cliRedirect,
		"client_id="+cli, "client_secret="+knownSecret), 401, "invalid_client")
	failed("rule 3: code of another app", basic, exchange(code(cli, cliRedirect), cliRedirect), 400, "invalid_grant")

	expired := code(bot, botRedirect)
	if _, err := api.db.Pool.Exec(t.Context(), `update oauth_authorization_codes
		set expires_at = now() - interval '1 second'
		where tenant = $1`, g.key.String()); err != nil {
		t.Fatal(err)
	}
	failed("rule 3: expired code", basic, exchange(expired, botRedirect), 400, "invalid_grant")

	g.account("regenerate", "POST", "/api/internal/identity/oauth/apps/"+botID+"/secret", ownerCookie, "", 200)
	failed("rule 6: old secret", basic, exchange("x", botRedirect), 401, "invalid_client")
	setSecret(t, botID)
	moderate(t, botID, "suspended", "Spam")
	failed("rule 6: suspended app", basic, exchange("x", botRedirect), 401, "invalid_client")

	g.token("flag off for the owner", "", "", exchange("x", cliRedirect, "client_id="+hidden), 404)
	g.token("unknown app while guests have the flag off", "", "", exchange("x", cliRedirect,
		"client_id=tdk_app_unknown"), 404)
	g.token("no app while guests have the flag off", "", "", exchange("x", cliRedirect), 404)
	g.tokenBody("unreadable form while guests have the flag off", "", nil, "code=%zz", 404)
}

// TestOAuthProtocolOversizedBody proves an oversized OAuth protocol body answers 404 while oauth-apps hides the
// endpoint from guests, and 413 with an empty body once the endpoint is visible. Token, revocation and device
// authorization share writeOAuthProtocolRequestError.
func TestOAuthProtocolOversizedBody(t *testing.T) {
	serialtest.Require(t, "OauthApps safe default")
	g := startOAuthGateway(t)
	oversized := "padding=" + strings.Repeat("a", documentedRequestBodyLimit+1)
	paths := []string{"/oauth/token", "/oauth/revoke", "/oauth/device_authorization"}

	for _, path := range paths {
		_, got := g.protocolRequest("hidden "+path, path, nil, oversized, http.StatusNotFound)
		if got != "" {
			t.Errorf("hidden %s: body=%q, want empty", path, got)
		}
	}

	restore := featureflags.OverrideOauthAppsSafeDefault(true)
	t.Cleanup(restore)
	for _, path := range paths {
		_, got := g.protocolRequest("visible "+path, path, nil, oversized, http.StatusRequestEntityTooLarge)
		if got != "" {
			t.Errorf("visible %s: body=%q, want empty", path, got)
		}
	}
	g.protocolRequest("visible unreadable form", "/oauth/token", nil, "code=%zz", http.StatusBadRequest,
		`"error":"invalid_request"`)
}

// TestOAuthMetadata reads the RFC 8414 document, which answers while oauth-apps is off.
func TestOAuthMetadata(t *testing.T) {
	g := startOAuthGateway(t)
	request, err := http.NewRequestWithContext(t.Context(), "GET",
		g.proxyURL+"/.well-known/oauth-authorization-server", nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Host = "account.tadoku.lab"
	request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	response, err := g.client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	raw, _ := io.ReadAll(response.Body)
	want := `{"authorization_endpoint":"` + gatewayIssuer + `/oauth/authorize",` +
		`"authorization_response_iss_parameter_supported":true,"code_challenge_methods_supported":["S256"],` +
		`"device_authorization_endpoint":"` + gatewayIssuer + `/oauth/device_authorization",` +
		`"grant_types_supported":["authorization_code","refresh_token",` +
		`"urn:ietf:params:oauth:grant-type:device_code"],"issuer":"` + gatewayIssuer + `",` +
		`"response_modes_supported":["query"],"response_types_supported":["code"],` +
		`"revocation_endpoint":"` + gatewayIssuer + `/oauth/revoke",` +
		`"revocation_endpoint_auth_methods_supported":["none","client_secret_basic","client_secret_post"],` +
		`"scopes_supported":["profile:read","logs:read","logs:write"],"token_endpoint":"` + gatewayIssuer +
		`/oauth/token","token_endpoint_auth_methods_supported":["none","client_secret_basic","client_secret_post"]}`
	if response.StatusCode != 200 || strings.TrimSpace(string(raw)) != want {
		t.Errorf("metadata: status=%d body=%s, want 200 %s", response.StatusCode, raw, want)
	}
}

// clientHeaderIgnored sends X-Client-Authorization beside a user session through Oathkeeper's session rule, then
// replays the JWT that rule signed to the token endpoint with valid client credentials in the header: the API reads
// the header only beside a client JWT, so the request names no app and gets 404.
func clientHeaderIgnored(t *testing.T, g *oauthGateway, basic string, form url.Values) {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), "GET",
		g.proxyURL+"/api/internal/authz/current-user/role", nil)
	if err != nil {
		t.Fatal(err)
	}
	request.Host = "tadoku.lab"
	request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	request.Header.Set("Cookie", g.cookie)
	request.Header.Set("X-Client-Authorization", basic)
	response, err := g.client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	if response.StatusCode != http.StatusOK {
		t.Fatalf("session with X-Client-Authorization: status %d, want 200", response.StatusCode)
	}

	replay, err := http.NewRequestWithContext(t.Context(), "POST", g.backendURL+"/oauth/token",
		strings.NewReader(form.Encode()))
	if err != nil {
		t.Fatal(err)
	}
	replay.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	replay.Header.Set("Authorization", g.session.Load().(string))
	replay.Header.Set("X-Client-Authorization", basic)
	replayed, err := g.client.Do(replay)
	if err != nil {
		t.Fatal(err)
	}
	defer replayed.Body.Close()
	raw, _ := io.ReadAll(replayed.Body)
	if replayed.StatusCode != http.StatusNotFound {
		t.Errorf("session JWT with X-Client-Authorization on the token endpoint: status %d body %s, want 404",
			replayed.StatusCode, raw)
	}
}

// token posts form to the token endpoint through Oathkeeper at the account host, after query in the URL and with
// authorization as the Authorization header, and checks that the response is no-store.
func (g *oauthGateway) token(name, query, authorization string, form url.Values, want int,
	wantBody ...string) *http.Response {
	g.t.Helper()
	header := http.Header{}
	if authorization != "" {
		header.Set("Authorization", authorization)
	}
	response, _ := g.tokenBody(name, query, header, form.Encode(), want, wantBody...)
	return response
}

func (g *oauthGateway) tokenBody(name, query string, header http.Header, body string, want int,
	wantBody ...string) (*http.Response, string) {
	g.t.Helper()
	return g.protocolRequest(name, "/oauth/token"+query, header, body, want, wantBody...)
}

// protocolRequest posts body to an OAuth protocol endpoint through Oathkeeper at the account host and checks that the
// response is no-store.
func (g *oauthGateway) protocolRequest(name, path string, header http.Header, body string, want int,
	wantBody ...string) (*http.Response, string) {
	g.t.Helper()
	request, err := http.NewRequestWithContext(g.t.Context(), "POST", g.proxyURL+path, strings.NewReader(body))
	if err != nil {
		g.t.Fatal(err)
	}
	request.Host = "account.tadoku.lab"
	request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	for key, values := range header {
		request.Header[key] = values
	}
	response, err := g.client.Do(request)
	if err != nil {
		g.t.Fatal(err)
	}
	defer response.Body.Close()
	raw, err := io.ReadAll(response.Body)
	if err != nil {
		g.t.Fatal(err)
	}
	got := string(raw)
	g.t.Logf("case=%s status=%d want=%d", name, response.StatusCode, want)
	if response.StatusCode != want || response.Header.Get("Cache-Control") != "no-store" {
		g.t.Errorf("%s: status=%d cache-control=%q body=%q, want %d and no-store", name, response.StatusCode,
			response.Header.Get("Cache-Control"), got, want)
	}
	for _, part := range wantBody {
		if !strings.Contains(got, part) {
			g.t.Errorf("%s: body=%q, want it to contain %q", name, got, part)
		}
	}
	return response, got
}

// basicCredentials encodes an HTTP Basic client ID and secret as RFC 6749 2.3.1 asks: each form-encoded first.
func basicCredentials(clientID, secret string) string {
	return base64.StdEncoding.EncodeToString([]byte(url.QueryEscape(clientID) + ":" + url.QueryEscape(secret)))
}

// setSecret gives the app knownSecret as its client secret.
func setSecret(t *testing.T, appID string) {
	t.Helper()
	_, err := api.db.Pool.Exec(t.Context(), `update oauth_apps
		set client_secret_hash = encode(sha256(convert_to($2, 'UTF8')), 'hex')
		where id = $1`, appID, knownSecret)
	if err != nil {
		t.Fatal(err)
	}
}
