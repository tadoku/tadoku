package e2e_test

import (
	"encoding/json"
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

type oauthAppView struct {
	ID             string   `json:"id"`
	ClientID       string   `json:"client_id"`
	HasSecret      bool     `json:"has_secret"`
	Scopes         []string `json:"scopes"`
	RedirectURIs   []string `json:"redirect_uris"`
	Status         string   `json:"status"`
	ConnectedUsers int      `json:"connected_users"`
	Moderation     *struct {
		Reason string `json:"reason"`
	} `json:"moderation"`
}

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
	app := func(raw string) oauthAppView {
		t.Helper()
		var view struct {
			oauthAppView
			App          *oauthAppView `json:"app"`
			ClientSecret string        `json:"client_secret"`
		}
		if err := json.Unmarshal([]byte(raw), &view); err != nil {
			t.Fatalf("decode %q: %v", raw, err)
		}
		if view.App != nil {
			return *view.App
		}
		return view.oauthAppView
	}
	const apps = "/api/internal/identity/oauth/apps"
	server := `{"name":" Shiori ","scopes":["logs:write","profile:read"],"server":true,"redirect_uris":[]}`

	check("flag off", "GET", apps, flagOffCookie, "", 404, "")
	check("flag off, before the body is read", "POST", apps, flagOffCookie, "{", 404, "")
	check("flag off, before the path is read", "GET", apps+"/not-a-uuid", flagOffCookie, "", 404, "")
	check("guest", "GET", "/api/internal/identity/oauth/connections", "", "", 404, "")
	check("no apps yet", "GET", apps, ownerCookie, "", 200, `{"apps":[]}`)

	created := check("server app", "POST", apps, ownerCookie, server, 201, `"client_secret":"tdk_secret_`)
	shiori := app(created)
	if !strings.HasPrefix(shiori.ClientID, "tdk_app_") || !shiori.HasSecret || shiori.Status != "needs_review" ||
		shiori.ConnectedUsers != 0 || strings.Join(shiori.Scopes, " ") != "logs:write profile:read" {
		t.Errorf("server app = %+v", shiori)
	}
	publicCreated := check("app without a secret", "POST", apps, ownerCookie,
		`{"name":"Reading CLI","scopes":["logs:read"],"server":false,`+
			`"redirect_uris":["https://example.com/cb","http://127.0.0.1:8080/cb","http://[::1]/cb","com.example.app:/cb"]}`,
		201, `"has_secret":false`)
	if strings.Contains(publicCreated, "client_secret") {
		t.Errorf("app without a secret got one: %s", publicCreated)
	}
	public := app(publicCreated)

	for _, test := range []struct{ name, body, code string }{
		{"blank name", `{"name":"  ","scopes":["logs:read"],"server":false,"redirect_uris":[]}`,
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
	} {
		body := fmt.Sprintf(`{"name":"Reader","scopes":["logs:read"],"server":false,"redirect_uris":[%q]}`, uri)
		check("redirect "+uri, "POST", apps, ownerCookie, body, 400, `"code":"invalid_redirect_uri","line":1`)
	}
	check("write from another origin", "POST", apps, ownerCookie+"|origin=https://evil.example", server, 403,
		`"code":"invalid_origin"`)

	check("another owner's app", "GET", apps+"/"+shiori.ID, otherCookie, "", 404, "")
	check("another owner's edit", "PUT", apps+"/"+shiori.ID, otherCookie,
		`{"scopes":["logs:read"],"redirect_uris":[]}`, 404, "")
	check("another owner's secret", "POST", apps+"/"+shiori.ID+"/secret", otherCookie, "", 404, "")
	check("another owner's delete", "DELETE", apps+"/"+shiori.ID, otherCookie, "", 404, "")
	check("banned account creates", "POST", apps, bannedCookie, server, 403, `"code":"banned_account"`)
	check("banned account edits", "PUT", apps+"/"+shiori.ID, bannedCookie,
		`{"scopes":["logs:read"],"redirect_uris":[]}`, 403, `"code":"banned_account"`)
	check("banned account lists", "GET", apps, bannedCookie, "", 200, `{"apps":[]}`)

	var oldHash string
	if err := api.db.Pool.QueryRow(t.Context(), "select client_secret_hash from oauth_apps where id = $1",
		shiori.ID).Scan(&oldHash); err != nil {
		t.Fatal(err)
	}
	check("regenerate", "POST", apps+"/"+shiori.ID+"/secret", ownerCookie, "", 200, `"client_secret":"tdk_secret_`)
	var newHash string
	if err := api.db.Pool.QueryRow(t.Context(), "select client_secret_hash from oauth_apps where id = $1",
		shiori.ID).Scan(&newHash); err != nil || newHash == oldHash {
		t.Errorf("regenerate kept the old secret hash: err=%v", err)
	}
	check("regenerate without a secret", "POST", apps+"/"+public.ID+"/secret", ownerCookie, "", 409,
		`"code":"app_not_active"`)

	reader := g.user(true)
	readerCookie := g.signIn(reader)
	token := g.issueFor(reader, shiori.ID, "logs:write", "profile:read")
	connections := "/api/internal/identity/oauth/connections"
	check("connection before use", "GET", connections, readerCookie, "", 200, `"app_name":"Shiori"`,
		`"owner_display_name":"Token Reader"`, `"scopes":["logs:write","profile:read"]`, `"status":"needs_review"`)
	if got := check("unused connection", "GET", connections, readerCookie, "", 200, ""); strings.Contains(got,
		"last_used_at") {
		t.Errorf("unused connection has last_used_at: %s", got)
	}
	g.check("token use", "GET", "/api/v1/me", bearer(token), "", "", 200, "")
	check("connection after use", "GET", connections, readerCookie, "", 200, `"last_used_at":"`)
	check("owner sees the connection", "GET", apps+"/"+shiori.ID, ownerCookie, "", 200, `"connected_users":1`)

	edited := app(check("narrow scopes", "PUT", apps+"/"+shiori.ID, ownerCookie,
		`{"scopes":["profile:read"],"redirect_uris":["https://bot.example/cb"]}`, 200, `"redirect_uris":["https://bot.example/cb"]`))
	if strings.Join(edited.Scopes, " ") != "profile:read" {
		t.Errorf("edited scopes = %v", edited.Scopes)
	}
	check("connection loses the removed scope", "GET", connections, readerCookie, "", 200,
		`"scopes":["profile:read"]`)

	moderate(t, shiori.ID, "suspended", "Duplicate logs")
	check("suspended app keeps its connection", "GET", connections, readerCookie, "", 200, `"status":"suspended"`)
	if got := check("suspension reason stays private", "GET", connections, readerCookie, "", 200, ""); strings.
		Contains(got, "Duplicate logs") {
		t.Errorf("connection shows the suspension reason: %s", got)
	}
	suspended := app(check("owner sees the suspension", "GET", apps+"/"+shiori.ID, ownerCookie, "", 200,
		`"status":"suspended"`))
	if suspended.Moderation == nil || suspended.Moderation.Reason != "Duplicate logs" {
		t.Errorf("suspended app moderation = %+v", suspended.Moderation)
	}
	check("edit a suspended app", "PUT", apps+"/"+shiori.ID, ownerCookie,
		`{"scopes":["profile:read"],"redirect_uris":[]}`, 409, `"code":"app_not_active"`)
	check("regenerate a suspended app's secret", "POST", apps+"/"+shiori.ID+"/secret", ownerCookie, "", 409,
		`"code":"app_not_active"`)
	moderate(t, shiori.ID, "rejected", "Spam")
	check("rejected app leaves Connected apps", "GET", connections, readerCookie, "", 200, `{"connections":[]}`)
	moderate(t, shiori.ID, "approved", "")

	check("remove access", "DELETE", connections+"/"+shiori.ID, readerCookie, "", 204, "")
	g.check("token after removal", "GET", "/api/v1/me", bearer(token), "", "", 401, "")
	check("removed again", "DELETE", connections+"/"+shiori.ID, readerCookie, "", 404, "")
	check("no connections", "GET", connections, readerCookie, "", 200, `{"connections":[]}`)

	for i := range 3 {
		check(fmt.Sprintf("app %d of 5", i+3), "POST", apps, ownerCookie,
			`{"name":"Extra app","scopes":["logs:read"],"server":false,"redirect_uris":[]}`, 201, "")
	}
	check("sixth app", "POST", apps, ownerCookie, server, 409, `"code":"app_limit_reached"`)

	logged := g.issueFor(reader, public.ID, "logs:read")
	check("delete app", "DELETE", apps+"/"+public.ID, ownerCookie, "", 204, "")
	check("deleted app", "GET", apps+"/"+public.ID, ownerCookie, "", 404, "")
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
// write, the account origin. A cookie ending in |origin=URL sends that Origin instead.
func (g *oauthGateway) account(name, method, path, cookie, body string, want int,
	wantBody ...string) (*http.Response, string) {
	g.t.Helper()
	cookie, origin, found := strings.Cut(cookie, "|origin=")
	if !found {
		origin = "https://tadoku.dev.lab"
	}
	request, err := http.NewRequestWithContext(g.t.Context(), method, g.proxyURL+path, strings.NewReader(body))
	if err != nil {
		g.t.Fatal(err)
	}
	request.Host = "tadoku.dev.lab"
	request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	if method != "GET" {
		request.Header.Set("Origin", origin)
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
