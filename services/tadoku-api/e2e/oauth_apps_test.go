package e2e_test

import (
	"fmt"
	"io"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"golang.org/x/crypto/bcrypt"
)

// TestOAuthAccountApps drives Your apps and Connected apps through Oathkeeper's identity rule in a branch tenant.
func TestOAuthAccountApps(t *testing.T) {
	g := startOAuthGateway(t)
	owner, other, banned, flagOff := g.user(true), g.user(true), g.user(true), g.user(false)
	g.relate("banned", banned)
	ownerCookie, otherCookie, bannedCookie, flagOffCookie :=
		g.signIn(owner), g.signIn(other), g.signIn(banned), g.signIn(flagOff)

	check := func(name, method, path, cookie, body string, want int, wantBody ...string) string {
		t.Helper()
		_, got := g.account(name, method, path, cookie, body, want, wantBody...)
		return got
	}
	appID := func(name string) string {
		t.Helper()
		id, _ := g.clientID(name)
		return id
	}
	const apps = "/api/internal/identity/oauth/apps"
	server := `{"name":" Shiori ","scopes":["logs:write","profile:read"],"server":true,"redirect_uris":[]}`

	check("flag off", "GET", apps, flagOffCookie, "", 404, "")
	check("flag off, before the body is read", "POST", apps, flagOffCookie, "{", 404, "")
	check("flag off, before the path is read", "GET", apps+"/not-a-uuid", flagOffCookie, "", 404, "")
	check("no apps yet", "GET", apps, ownerCookie, "", 200, `{"apps":[]}`)

	check("server app", "POST", apps, ownerCookie, server, 201, `"client_secret":"tdk_secret_`, `"has_secret":true`,
		`"name":"Shiori"`)
	shiori := appID("Shiori")
	publicCreated := check("app without a secret", "POST", apps, ownerCookie,
		`{"name":"Public CLI","scopes":["logs:read"],"server":false,`+
			`"redirect_uris":["https://example.com/cb","http://127.0.0.1:8080/cb","http://[::1]/cb",`+
			`"com.example.app:/cb"]}`,
		201, `"has_secret":false`)
	if strings.Contains(publicCreated, "client_secret") {
		t.Errorf("app without a secret got one: %s", publicCreated)
	}
	public := appID("Public CLI")

	for _, test := range []struct{ name, body, code string }{
		{"blank name", `{"name":"  ","scopes":["logs:read"],"server":false,"redirect_uris":[]}`,
			`"code":"app_name_required"`},
		{"Hangul fillers", `{"name":"\u3164\u3164\u3164","scopes":["logs:read"],"server":false,"redirect_uris":[]}`,
			`"code":"app_name_required"`},
		{"zero-width spaces", `{"name":"\u200b\u200b\u200b","scopes":["logs:read"],"server":false,` +
			`"redirect_uris":[]}`, `"code":"app_name_required"`},
		{"Braille blanks", `{"name":"\u2800\u2800\u2800","scopes":["logs:read"],"server":false,"redirect_uris":[]}`,
			`"code":"app_name_required"`},
		{"short name", `{"name":"ab","scopes":["logs:read"],"server":false,"redirect_uris":[]}`,
			`"code":"invalid_app_name"`},
		{"long name", `{"name":"` + strings.Repeat("あ", 41) + `","scopes":["logs:read"],"server":false,` +
			`"redirect_uris":[]}`, `"code":"invalid_app_name"`},
		{"control character", `{"name":"Bad\u0007App","scopes":["logs:read"],"server":false,"redirect_uris":[]}`,
			`"code":"app_name_format"`},
		{"no scopes", `{"name":"Reader","scopes":[],"server":false,"redirect_uris":[]}`, `"code":"scopes_required"`},
		{"wildcard", `{"name":"Reader","scopes":["logs:read"],"server":false,` +
			`"redirect_uris":["https://a.example/cb","https://*.example/cb"]}`,
			`"code":"wildcard_redirect_uri","line":2`},
	} {
		check(test.name, "POST", apps, ownerCookie, test.body, 400, test.code)
	}
	for _, uri := range []string{
		"http://example.com/cb", "http://localhost/cb", "https://example.com/cb#x", "https://user@example.com/cb",
		"javascript:alert(1)", "/relative", "https:///cb", "https://example.com/a b",
		"a.b:opaque", "a.:/cb", "com.example.app:", "https://example.com/\u0080",
	} {
		body := fmt.Sprintf(`{"name":"Reader","scopes":["logs:read"],"server":false,"redirect_uris":[%q]}`, uri)
		check("redirect "+uri, "POST", apps, ownerCookie, body, 400, `"code":"invalid_redirect_uri","line":1`)
	}
	tooMany := strings.TrimSuffix(strings.Repeat(`"https://example.com/cb",`, 11), ",")
	check("eleven redirect URLs", "POST", apps, ownerCookie,
		`{"name":"Reader","scopes":["logs:read"],"server":false,"redirect_uris":[`+tooMany+`]}`, 400,
		`"code":"invalid_redirect_uri","line":11`)

	check("another owner's app", "GET", apps+"/"+shiori, otherCookie, "", 404, "")
	check("another owner's edit", "PUT", apps+"/"+shiori, otherCookie,
		`{"scopes":["logs:read"],"redirect_uris":[]}`, 404, "")
	check("another owner's secret", "POST", apps+"/"+shiori+"/secret", otherCookie, "", 404, "")
	check("another owner's delete", "DELETE", apps+"/"+shiori, otherCookie, "", 404, "")
	check("banned account creates", "POST", apps, bannedCookie, server, 403, `"code":"banned_account"`)
	check("banned account edits", "PUT", apps+"/"+shiori, bannedCookie,
		`{"scopes":["logs:read"],"redirect_uris":[]}`, 403, `"code":"banned_account"`)
	check("banned account lists", "GET", apps, bannedCookie, "", 200, `{"apps":[]}`)

	var oldHash string
	if err := api.db.Pool.QueryRow(t.Context(), "select client_secret_hash from oauth_apps where id = $1",
		shiori).Scan(&oldHash); err != nil {
		t.Fatal(err)
	}
	check("regenerate", "POST", apps+"/"+shiori+"/secret", ownerCookie, "", 200, `"client_secret":"tdk_secret_`)
	var newHash string
	if err := api.db.Pool.QueryRow(t.Context(), "select client_secret_hash from oauth_apps where id = $1",
		shiori).Scan(&newHash); err != nil || newHash == oldHash {
		t.Errorf("regenerate kept the old secret hash: err=%v", err)
	}
	check("regenerate without a secret", "POST", apps+"/"+public+"/secret", ownerCookie, "", 409,
		`"code":"app_not_active"`)

	reader := g.user(true)
	readerCookie := g.signIn(reader)
	token := g.issueFor(reader, shiori, "logs:write", "profile:read")
	connections := "/api/internal/identity/oauth/connections"
	check("connection before use", "GET", connections, readerCookie, "", 200, `"app_name":"Shiori"`,
		`"owner_display_name":"Token Reader"`, `"scopes":["logs:write","profile:read"]`, `"status":"needs_review"`)
	if got := check("unused connection", "GET", connections, readerCookie, "", 200, ""); strings.Contains(got,
		"last_used_at") {
		t.Errorf("unused connection has last_used_at: %s", got)
	}
	g.check("token use", "GET", "/api/v1/me", bearer(token), "", "", 200, "")
	check("connection after use", "GET", connections, readerCookie, "", 200, `"last_used_at":"`)
	check("owner sees the connection", "GET", apps+"/"+shiori, ownerCookie, "", 200, `"connected_users":1`)

	check("narrow scopes", "PUT", apps+"/"+shiori, ownerCookie,
		`{"scopes":["profile:read"],"redirect_uris":["https://bot.example/cb"]}`, 200, `"scopes":["profile:read"]`)
	check("connection loses the removed scope", "GET", connections, readerCookie, "", 200,
		`"scopes":["profile:read"]`)

	moderate(t, shiori, "suspended", "Duplicate logs")
	check("suspended app keeps its connection", "GET", connections, readerCookie, "", 200, `"status":"suspended"`)
	if got := check("suspension reason stays private", "GET", connections, readerCookie, "", 200, ""); strings.
		Contains(got, "Duplicate logs") {
		t.Errorf("connection shows the suspension reason: %s", got)
	}
	check("owner sees the suspension", "GET", apps+"/"+shiori, ownerCookie, "", 200,
		`"moderation":{"at":"`, `"reason":"Duplicate logs"}`, `"status":"suspended"`)
	check("edit a suspended app", "PUT", apps+"/"+shiori, ownerCookie,
		`{"scopes":["profile:read"],"redirect_uris":[]}`, 409, `"code":"app_not_active"`)
	check("regenerate a suspended app's secret", "POST", apps+"/"+shiori+"/secret", ownerCookie, "", 409,
		`"code":"app_not_active"`)
	moderate(t, shiori, "rejected", "Spam")
	check("rejected app leaves Connected apps", "GET", connections, readerCookie, "", 200, `{"connections":[]}`)
	moderate(t, shiori, "approved", "")

	check("remove access", "DELETE", connections+"/"+shiori, readerCookie, "", 204, "")
	g.check("token after removal", "GET", "/api/v1/me", bearer(token), "", "", 401, "")
	check("removed again", "DELETE", connections+"/"+shiori, readerCookie, "", 404, "")
	check("no connections", "GET", connections, readerCookie, "", 200, `{"connections":[]}`)

	check("clear redirect URLs with null", "PUT", apps+"/"+public, ownerCookie,
		`{"scopes":["logs:read"],"redirect_uris":null}`, 200, `"redirect_uris":[]`)
	for i := range 3 {
		check(fmt.Sprintf("app %d of 5 without redirect URLs", i+3), "POST", apps, ownerCookie,
			`{"name":"Extra app","scopes":["logs:read"],"server":false}`, 201, `"redirect_uris":[]`)
	}
	check("sixth app", "POST", apps, ownerCookie, server, 409, `"code":"app_limit_reached"`)

	logged := g.issueFor(reader, public, "logs:read")
	check("delete app", "DELETE", apps+"/"+public, ownerCookie, "", 204, "")
	check("deleted app", "GET", apps+"/"+public, ownerCookie, "", 404, "")
	g.check("token of a deleted app", "GET", "/api/v1/me", bearer(logged), "", "", 401, "")
	check("app after deletion", "POST", apps, ownerCookie, server, 201, "")

	var audited int
	err := api.db.Pool.QueryRow(t.Context(), `select count(distinct action)
		from moderation_audit_log
		where tenant = $1
			and action in ('create_oauth_app', 'update_oauth_app', 'regenerate_oauth_app_secret', 'delete_oauth_app')`,
		g.key.String()).Scan(&audited)
	if err != nil || audited != 4 {
		t.Errorf("audited app actions = %d, err=%v, want 4", audited, err)
	}
	err = api.db.Pool.QueryRow(t.Context(), `select count(*)
		from moderation_audit_log
		where tenant = $1
			and action = 'revoke_oauth_grant'
			and metadata->>'source' = 'connected_apps'`,
		g.key.String()).Scan(&audited)
	if err != nil || audited != 1 {
		t.Errorf("audited connection removals = %d, err=%v, want 1", audited, err)
	}
}

func TestOAuthAppPublication(t *testing.T) {
	g := startOAuthGateway(t)
	owner := g.user(true)
	cookie := g.signIn(owner)
	other := g.signIn(g.user(true))

	const apps = "/api/internal/identity/oauth/apps"
	const profiles = "/api/internal/immersion/apps/"
	const settings = `"scopes":["logs:write"],"redirect_uris":["https://example.com/callback"]`
	g.account("private by default", "POST", apps, cookie,
		`{"name":"PageTurn","server":true,`+settings+`}`, 201, `"published":false`)
	id, _ := g.clientID("PageTurn")
	profile := profiles + id
	publish := `{"publish":true,` + settings + `}`
	g.account("other account cannot publish", "PUT", apps+"/"+id, other, publish, 404, "")
	g.check("private app", "GET", profile, "", "", "", 404, "")
	g.account("publish existing app", "PUT", apps+"/"+id, cookie, publish, 200, `"published":true`)
	g.check("guest sees published app", "GET", profile, "", "", "", 200, `"name":"PageTurn"`)

	g.account("ordinary edit keeps publication", "PUT", apps+"/"+id, cookie,
		`{"scopes":["profile:read"],"redirect_uris":[]}`, 200, `"published":true`)
	g.check("current permissions", "GET", profile, "", "", "", 200, `"scopes":["profile:read"]`)
	for _, status := range []string{"suspended", "rejected"} {
		moderate(t, id, status, "Private reason")
		g.check(status, "GET", profile, "", "", "", 404, "")
	}
	moderate(t, id, "approved", "")
	g.check("reviewed app", "GET", profile, "", "", "", 200, `"reviewed":true`)
	g.account("delete published app", "DELETE", apps+"/"+id, cookie, "", 204, "")
	g.check("deleted app", "GET", profile, "", "", "", 404, "")

	g.account("publish at registration", "POST", apps, cookie,
		`{"name":"Bookworm","server":false,"publish":true,`+settings+`}`, 201, `"published":true`)
	id, _ = g.clientID("Bookworm")
	g.check("new public app", "GET", profiles+id, "", "", "", 200, `"name":"Bookworm"`)
}

func moderate(t *testing.T, appID, status, reason string) {
	t.Helper()
	_, err := api.db.Pool.Exec(t.Context(), `update oauth_apps
		set status = $2,
			approved_at = case
				when $2 = 'approved' then now()
			end,
			status_reason = nullif($3, ''),
			status_changed_at = case
				when $3 <> '' then now()
			end
		where id = $1`, appID, status, reason)
	if err != nil {
		t.Fatal(err)
	}
}

// signIn sets user's password and returns the session cookie a login through Oathkeeper issues.
func (g *oauthGateway) signIn(user uuid.UUID) string {
	g.t.Helper()
	hash, err := bcrypt.GenerateFromPassword([]byte(identityFixturePassword), bcrypt.MinCost)
	if err != nil {
		g.t.Fatal(err)
	}
	if _, err := api.db.Pool.Exec(g.t.Context(), "update accounts set password_hash = $2 where user_id = $1", user,
		string(hash)); err != nil {
		g.t.Fatal(err)
	}

	body := fmt.Sprintf(`{"email":"%s@example.test","password":%q}`, user, identityFixturePassword)
	response, _ := g.account("sign in", "POST", "/api/internal/identity/login", "", body, 200)
	cookies := response.Cookies()
	if len(cookies) != 1 {
		g.t.Fatalf("sign in issued %d cookies", len(cookies))
	}
	return cookies[0].Name + "=" + cookies[0].Value
}

// issueFor issues a development access token for user under an existing app.
func (g *oauthGateway) issueFor(user uuid.UUID, appID string, scopes ...string) oauth.IssuedToken {
	g.t.Helper()
	app := uuid.MustParse(appID)
	var issued oauth.IssuedToken
	err := postgres.RunInTransaction(tenant.WithKey(g.t.Context(), g.key), api.db.AppPool,
		func(ctx postgres.TxContext) error {
			var err error
			issued, err = g.service.IssueDevelopmentToken(ctx,
				oauth.DevelopmentToken{UserID: user, App: &app, Scopes: scopes}, time.Now())
			return err
		})
	if err != nil {
		g.t.Fatal(err)
	}
	return issued
}

// account sends an account-screen request through Oathkeeper as the browser does: with the session cookie and, for a
// write, the account origin.
func (g *oauthGateway) account(name, method, path, cookie, body string, want int,
	wantBody ...string) (*http.Response, string) {
	g.t.Helper()
	request, err := http.NewRequestWithContext(g.t.Context(), method, g.proxyURL+path, strings.NewReader(body))
	if err != nil {
		g.t.Fatal(err)
	}
	request.Host = "tadoku.lab"
	request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	if method != "GET" {
		request.Header.Set("Origin", "https://tadoku.lab")
		request.Header.Set("Content-Type", "application/json")
	}
	if cookie != "" {
		request.Header.Set("Cookie", cookie)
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
	if response.StatusCode != want {
		g.t.Errorf("%s: status=%d body=%q, want %d", name, response.StatusCode, got, want)
	}
	for _, part := range wantBody {
		if !strings.Contains(got, part) {
			g.t.Errorf("%s: body=%q, want it to contain %q", name, got, part)
		}
	}
	return response, got
}
