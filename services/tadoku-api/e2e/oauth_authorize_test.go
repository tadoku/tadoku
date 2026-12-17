package e2e_test

import (
	"fmt"
	"io"
	"net/http"
	"net/url"
	"strings"
	"testing"

	"github.com/google/uuid"
)

const (
	authorization      = "/api/internal/identity/oauth/authorization"
	gatewayIssuer      = "https://gateway-0123abcd.account.tadoku.lab"
	gatewayCodePage    = gatewayIssuer + "/oauth/code"
	rfc7636Challenge   = "E9Melhoa2OwvFrEMTJguCHaoeK1t8URWbuGJSstw-cM"
	encodedIssuerParam = `iss=https%3A%2F%2Fgateway-0123abcd.account.tadoku.lab`
	// Test safety: JSON responses escape the & between query parameters.
	jsonAmp = "\\u0026"
)

// authorizeQuery builds an authorize request for the S256 challenge of RFC 7636's example verifier with state s1,
// with changes applied.
func authorizeQuery(clientID, redirectURI, scope string, changes ...string) string {
	values := url.Values{
		"response_type":         {"code"},
		"client_id":             {clientID},
		"redirect_uri":          {redirectURI},
		"scope":                 {scope},
		"state":                 {"s1"},
		"code_challenge":        {rfc7636Challenge},
		"code_challenge_method": {"S256"},
	}
	return changed(values, changes...).Encode()
}

// changed applies each change to values: key=value to set, key= to drop, or +key=value to repeat a parameter.
func changed(values url.Values, changes ...string) url.Values {
	for _, change := range changes {
		key, value, _ := strings.Cut(change, "=")
		switch {
		case strings.HasPrefix(key, "+"):
			values.Add(key[1:], value)
		case value == "":
			values.Del(key)
		default:
			values.Set(key, value)
		}
	}
	return values
}

func (g *oauthGateway) clientID(name string) (string, string) {
	g.t.Helper()
	var id, clientID string
	err := api.db.Pool.QueryRow(g.t.Context(), `select id, client_id
		from oauth_apps
		where tenant = $1
			and name = $2`, g.key.String(), name).Scan(&id, &clientID)
	if err != nil {
		g.t.Fatal(err)
	}
	return id, clientID
}

// TestOAuthAuthorizeRequests checks authorize requests through Oathkeeper in a branch tenant: plan rules 1, 2, 4, 7,
// 8 and 14. Errors about the app or its redirect URL are a 400 for an error page; the rest redirect to the app.
func TestOAuthAuthorizeRequests(t *testing.T) {
	g := startOAuthGateway(t)
	owner, user, flagOff := g.user(true), g.user(true), g.user(false)
	ownerCookie, userCookie, flagOffCookie := g.signIn(owner), g.signIn(user), g.signIn(flagOff)
	g.account("server app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Bot","scopes":["logs:read","profile:read"],"server":true,`+
			`"redirect_uris":["https://bot.example/cb","https://bot.example/cb?x=1"]}`, 201)
	g.account("app without a secret", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"CLI","scopes":["logs:read","logs:write"],"server":false,"redirect_uris":[]}`, 201)
	botID, bot := g.clientID("Bot")
	_, cli := g.clientID("CLI")
	find := func(name, query string, want int, wantBody ...string) string {
		t.Helper()
		_, got := g.account(name, "GET", authorization+"?query="+url.QueryEscape(query), userCookie, "", want,
			wantBody...)
		return got
	}

	errorPage := func(name, query, code string) {
		t.Helper()
		if got := find(name, query, 400, `"code":"`+code+`"`); strings.Contains(got, "location") {
			t.Errorf("%s: an error page carries a location: %s", name, got)
		}
	}
	errorPage("rule 8: unknown app", authorizeQuery("tdk_app_unknown", "https://bot.example/cb", "logs:read"),
		"unknown_client")
	for _, clientID := range []string{"\x00", "\xff"} {
		errorPage(fmt.Sprintf("rule 8: client_id %q", clientID), authorizeQuery(clientID, "https://bot.example/cb",
			"logs:read"), "unknown_client")
	}
	errorPage("rule 8: no client_id", authorizeQuery(bot, "https://bot.example/cb", "logs:read", "client_id="),
		"unknown_client")
	errorPage("rule 8: repeated client_id", authorizeQuery(bot, "https://bot.example/cb", "logs:read",
		"+client_id="+bot), "unknown_client")
	errorPage("rule 8: no redirect_uri", authorizeQuery(bot, "", "logs:read", "redirect_uri="), "invalid_redirect_uri")
	for _, redirect := range []string{
		"https://bot.example/cb/", "https://bot.example/cb?y=2", "https://bot.example/other", "http://bot.example/cb",
		"http://localhost:8080/cb", "https://bot.example/cb#f", "https://u@bot.example/cb", "http://127.0.0.1:9/cb",
		"http://[::1]:9/cb", gatewayCodePage,
	} {
		errorPage("rule 2: "+redirect, authorizeQuery(bot, redirect, "logs:read"), "invalid_redirect_uri")
	}
	for _, redirect := range []string{
		"http://localhost/cb", "http://127.0.0.1:1/cb#x", "http://u@127.0.0.1/cb", "http://127.0.0.1:1/c b",
		"http://127.0.0.1:1/c\u3000b", "http://127.0.0.1:1/" + strings.Repeat("a", 2048), "http://127.0.0.1:1/\xff",
	} {
		errorPage("rule 2 without a secret: "+redirect, authorizeQuery(cli, redirect, "logs:read"),
			"invalid_redirect_uri")
	}

	find("registered URL with its query", authorizeQuery(bot, "https://bot.example/cb?x=1", "logs:read"), 200,
		`"consent":{`, `"app_name":"Bot"`, `"code_page":false`, `"reviewed":false`, `"scopes":["logs:read"]`,
		`"granted_scopes":[]`)
	find("loopback on any port", authorizeQuery(cli, "http://127.0.0.1:53682/callback", "logs:read"), 200,
		`"consent":{`)
	find("IPv6 loopback", authorizeQuery(cli, "http://[::1]/x", "logs:read logs:write"), 200, `"consent":{`)
	find("code page", authorizeQuery(cli, gatewayCodePage, "logs:read"), 200, `"code_page":true`)

	redirect := func(name, query, wantError string) {
		t.Helper()
		find(name, query, 200, `"redirect":{"location":"https://bot.example/cb?error=`+wantError+
			jsonAmp+`state=s1`+jsonAmp+encodedIssuerParam+`"}`)
	}
	ok := "https://bot.example/cb"
	redirect("rule 1: plain", authorizeQuery(bot, ok, "logs:read", "code_challenge_method=plain"), "invalid_request")
	redirect("rule 1: no method", authorizeQuery(bot, ok, "logs:read", "code_challenge_method="), "invalid_request")
	redirect("rule 1: no challenge", authorizeQuery(bot, ok, "logs:read", "code_challenge="), "invalid_request")
	redirect("rule 1: short challenge", authorizeQuery(bot, ok, "logs:read", "code_challenge=abc"), "invalid_request")
	redirect("rule 4: implicit", authorizeQuery(bot, ok, "logs:read", "response_type=token"),
		"unsupported_response_type")
	redirect("repeated scope", authorizeQuery(bot, ok, "logs:read", "+scope=logs:read"), "invalid_request")
	redirect("rule 14: scope outside the app's", authorizeQuery(bot, ok, "logs:write"), "invalid_scope")
	redirect("rule 14: unknown scope", authorizeQuery(bot, ok, "email:read"), "invalid_scope")
	redirect("no scope", authorizeQuery(bot, ok, "logs:read", "scope="), "invalid_scope")
	find("rule 7: state returns byte for byte", authorizeQuery(bot, ok, "logs:write", "state=a b/é&c"), 200,
		`?error=invalid_scope`+jsonAmp+`state=a+b%2F%C3%A9%26c`+jsonAmp+encodedIssuerParam)

	moderate(t, botID, "suspended", "Spam")
	errorPage("rule 8: suspended app", authorizeQuery(bot, ok, "logs:read"), "app_not_active")
	moderate(t, botID, "rejected", "Spam")
	errorPage("rule 8: rejected app", authorizeQuery(bot, ok, "logs:read"), "app_not_active")

	g.account("flag off", "GET", authorization+"?query="+url.QueryEscape(authorizeQuery(cli, gatewayCodePage,
		"logs:read")), flagOffCookie, "", 404, "")
}

// TestOAuthAuthorizeDecisions allows and denies authorize requests through Oathkeeper in a branch tenant: codes and
// their lifetimes, consent asked again only for more scopes, a recent login for logs:write, banned users and the
// 25-user limit of an app Tadoku has not approved.
func TestOAuthAuthorizeDecisions(t *testing.T) {
	g := startOAuthGateway(t)
	owner, user, banned := g.user(true), g.user(true), g.user(true)
	g.relate("banned", banned)
	ownerCookie, userCookie, bannedCookie := g.signIn(owner), g.signIn(user), g.signIn(banned)
	g.account("app without a secret", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"CLI","scopes":["logs:read","logs:write"],"server":false,"redirect_uris":[]}`, 201)
	cliID, cli := g.clientID("CLI")
	decide := func(name, cookie, query string, allow bool, want int, wantBody ...string) {
		t.Helper()
		body := fmt.Sprintf(`{"query":%q,"allow":%t}`, query, allow)
		g.account(name, "POST", authorization, cookie, body, want, wantBody...)
	}
	loopback := authorizeQuery(cli, "http://127.0.0.1:53682/cb", "logs:read")

	decide("rule 9: allow without a session, as a guest the flag hides the route from", "", loopback, true, 404)
	allow := fmt.Sprintf(`{"query":%q,"allow":true}`, loopback)
	for _, origin := range []string{"https://evil.example", "null", ""} {
		forgedAllow(t, g, origin, userCookie, allow)
	}
	codeLifetimes(t, g, nil)
	decide("deny", userCookie, loopback, false, 200,
		`{"location":"http://127.0.0.1:53682/cb?error=access_denied`+jsonAmp+`state=s1`+jsonAmp+encodedIssuerParam+
			`"}`)
	decide("allow", userCookie, loopback, true, 200, `{"location":"http://127.0.0.1:53682/cb?code=`,
		jsonAmp+`state=s1`+jsonAmp+encodedIssuerParam+`"}`)
	decide("allow to the code page", userCookie, authorizeQuery(cli, gatewayCodePage, "logs:read"), true, 200,
		`{"location":"`+gatewayCodePage+`?code=`)
	codeLifetimes(t, g, []int{60, 300})
	g.account("consent is not asked again", "GET", authorization+"?query="+url.QueryEscape(loopback), userCookie,
		"", 200, `"granted":true`)
	g.account("more scopes ask again", "GET", authorization+"?query="+url.QueryEscape(authorizeQuery(cli,
		"http://127.0.0.1:53682/cb", "logs:read logs:write")), userCookie, "", 200, `"granted":false`,
		`"granted_scopes":["logs:read"]`)

	staleSession(t, g, user)
	writes := authorizeQuery(cli, "http://127.0.0.1:53682/cb", "logs:write")
	decide("logs:write after an old login", userCookie, writes, true, 401, `"code":"stale_session"`)
	decide("logs:read after an old login", userCookie, loopback, true, 200, `?code=`)
	decide("banned", bannedCookie, loopback, true, 403, `"code":"banned_account"`)

	connectUsers(t, g, cliID, 25)
	newcomer := g.user(true)
	newcomerCookie := g.signIn(newcomer)
	g.account("full app", "GET", authorization+"?query="+url.QueryEscape(loopback), newcomerCookie, "", 200,
		`"full":true`)
	decide("full app refuses a new user", newcomerCookie, loopback, true, 409, `"code":"app_full"`)
	decide("full app keeps its users", userCookie, loopback, true, 200, `?code=`)
	moderate(t, cliID, "approved", "")
	decide("approved app has no limit", newcomerCookie, loopback, true, 200, `?code=`)

	var consents, denials int
	err := api.db.Pool.QueryRow(t.Context(), `select
			count(*) filter (where action = 'grant_oauth_consent'),
			count(*) filter (where action = 'deny_oauth_consent')
		from moderation_audit_log
		where tenant = $1`, g.key.String()).Scan(&consents, &denials)
	if err != nil || consents != 5 || denials != 1 {
		t.Errorf("audited consents=%d denials=%d err=%v, want 5 and 1", consents, denials, err)
	}
}

// codeLifetimes checks the seconds each unused code of the tenant has left, in order of expiry, within a second.
func codeLifetimes(t *testing.T, g *oauthGateway, want []int) {
	t.Helper()
	rows, err := api.db.Pool.Query(t.Context(), `select extract(epoch from expires_at - now())::int
		from oauth_authorization_codes
		where tenant = $1
			and used_at is null
		order by expires_at`, g.key.String())
	if err != nil {
		t.Fatal(err)
	}
	var got []int
	for rows.Next() {
		var seconds int
		if err := rows.Scan(&seconds); err != nil {
			t.Fatal(err)
		}
		got = append(got, seconds)
	}
	if rows.Err() != nil || len(got) != len(want) {
		t.Fatalf("code lifetimes %v (err %v), want %v", got, rows.Err(), want)
	}
	for i := range want {
		if got[i] < want[i]-1 || got[i] > want[i] {
			t.Errorf("code lifetimes %v, want %v", got, want)
		}
	}
}

func staleSession(t *testing.T, g *oauthGateway, user uuid.UUID) {
	t.Helper()
	_, err := api.db.Pool.Exec(t.Context(), `update sessions
		set authenticated_at = now() - interval '2 hours'
		where tenant = $1
			and user_id = $2`, g.key.String(), user)
	if err != nil {
		t.Fatal(err)
	}
}

// connectUsers gives the app count active grants of new users.
func connectUsers(t *testing.T, g *oauthGateway, appID string, count int) {
	t.Helper()
	_, err := api.db.Pool.Exec(t.Context(), `with fixture_users as (
			insert into users (tenant, id, display_name)
			select $1, uuid_generate_v4(), 'Connected ' || n
			from generate_series(1, $3::int) as n
			returning tenant, id
		),
		fixture_accounts as (
			insert into accounts (tenant, user_id, email, email_normalized, password_hash)
			select tenant, id, id::text || '@example.test', id::text || '@example.test', 'unused'
			from fixture_users
			returning tenant, user_id
		)
		insert into oauth_grants (tenant, user_id, app_id, scopes)
		select tenant, user_id, $2, '{logs:read}'
		from fixture_accounts`, g.key.String(), appID, count)
	if err != nil {
		t.Fatal(err)
	}
}

// forgedAllow sends an allow with the user's session cookie from origin, as a form on another site would, and wants
// the same-origin check to refuse it.
func forgedAllow(t *testing.T, g *oauthGateway, origin, cookie, body string) {
	t.Helper()
	request, err := http.NewRequestWithContext(t.Context(), "POST", g.proxyURL+authorization, strings.NewReader(body))
	if err != nil {
		t.Fatal(err)
	}
	request.Host = "tadoku.lab"
	request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Cookie", cookie)
	if origin != "" {
		request.Header.Set("Origin", origin)
	}
	response, err := g.client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	raw, _ := io.ReadAll(response.Body)
	response.Body.Close()
	if response.StatusCode != http.StatusForbidden || !strings.Contains(string(raw), `"code":"invalid_origin"`) {
		t.Errorf("rule 9: allow from origin %q: status=%d body=%s, want 403 invalid_origin", origin,
			response.StatusCode, raw)
	}
}
