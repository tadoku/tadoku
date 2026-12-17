package e2e_test

import (
	"context"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/google/uuid"
)

// TestOAuthAdminApps drives the admin Applications operations through Oathkeeper's profile rule in a branch tenant:
// what approving, suspending, unsuspending, rejecting and deleting an app do to its users, tokens, sign-ins, logs and
// the audit log. TestIdentityOAuthHidden and TestProfileOAuthApps cover who may use them.
func TestOAuthAdminApps(t *testing.T) {
	g := startOAuthGateway(t)
	admin, owner, user := g.user(true), g.user(true), g.user(true)
	g.relate("admins", admin)
	adminCookie, ownerCookie, userCookie := g.signIn(admin), g.signIn(owner), g.signIn(user)
	g.account("server app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Bot","scopes":["logs:read","profile:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	g.account("app without a secret", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"CLI","scopes":["logs:read"],"server":false,"redirect_uris":[]}`, 201)
	botID, bot := g.clientID("Bot")
	cliID, cli := g.clientID("CLI")
	setSecret(t, botID)
	basic := http.Header{"Authorization": {"Basic " + basicCredentials(bot, knownSecret)}}

	const apps = "/api/internal/profile/oauth-apps"
	check := func(name, method, path, cookie, body string, want int, wantBody ...string) string {
		t.Helper()
		_, got := g.account(name, method, path, cookie, body, want, wantBody...)
		return got
	}
	moderation := func(name, appID, cookie, body string, want int, wantBody ...string) {
		t.Helper()
		check(name, "POST", apps+"/"+appID+"/moderation", cookie, body, want, wantBody...)
	}

	check("list", "GET", apps, adminCookie, "", 200, `"name":"Bot"`, `"name":"CLI"`,
		`"owner":{"display_name":"Token Reader","id":"`+owner.String()+`"}`, `"status":"needs_review"`,
		`"scopes":["logs:read","profile:read"]`, `"connected_users":0`)
	check("unknown app", "GET", apps+"/00000000-0000-4000-8000-000000000000", adminCookie, "", 404)
	moderation("suspend without a reason", botID, adminCookie, `{"action":"suspend","reason":"  "}`, 400)
	moderation("unknown action", botID, adminCookie, `{"action":"ban","reason":"Spam"}`, 400)
	moderation("unsuspend an app that is not suspended", botID, adminCookie,
		`{"action":"unsuspend","reason":"Fixed"}`, 409, `"error":"app_status_changed"`)

	connectUsers(t, g, cliID, 25)
	loopback := authorizeQuery(cli, "http://127.0.0.1:53682/cb", "logs:read")
	g.account("unreviewed app is full", "GET", authorization+"?query="+url.QueryEscape(loopback), userCookie, "", 200,
		`"full":true`, `"reviewed":false`)
	check("connected users while unreviewed", "GET", apps+"/"+cliID, adminCookie, "", 200, `"connected_users":25`)
	moderation("approve", cliID, adminCookie, `{"action":"approve"}`, 204)
	g.account("approval lifts the limit and the note", "GET", authorization+"?query="+url.QueryEscape(loopback),
		userCookie, "", 200, `"full":false`, `"reviewed":true`)
	g.allow(userCookie, loopback)
	moderation("approve again", cliID, adminCookie, `{"action":"approve"}`, 409, `"error":"app_status_changed"`)

	access, refresh := g.tokens("connect", basic, url.Values{"grant_type": {"authorization_code"},
		"code": {g.authorizationCode(userCookie, bot, botRedirect, "profile:read")}, "redirect_uri": {botRedirect},
		"code_verifier": {rfc7636Verifier}})
	g.check("token before suspension", "GET", "/api/v1/me", "Bearer "+access, "", "", 200, "")
	seedAppLogs(t, g, botID, user)
	moderation("suspend", botID, adminCookie, `{"action":"suspend","reason":"Spam bursts"}`, 204)
	g.check("suspended app's request", "GET", "/api/v1/me", "Bearer "+access, "", "", 403, `"app_suspended"`)
	g.tokenBody("suspended app's refresh", "", basic, url.Values{"grant_type": {"refresh_token"},
		"refresh_token": {refresh}}.Encode(), 401, `"error":"invalid_client"`)
	g.account("suspended app's sign-in", "GET", authorization+"?query="+url.QueryEscape(authorizeQuery(bot,
		botRedirect, "profile:read")), userCookie, "", 400, `"code":"app_not_active"`)
	check("suspension keeps connections", "GET", "/api/internal/identity/oauth/connections", userCookie, "", 200,
		`"app_name":"Bot"`, `"status":"suspended"`)
	check("owner sees the reason", "GET", "/api/internal/identity/oauth/apps/"+botID, ownerCookie, "", 200,
		`"reason":"Spam bursts"`)
	check("suspended app", "GET", apps+"/"+botID, adminCookie, "", 200, `"status":"suspended"`,
		`"client_id":"`+bot+`"`, `"has_secret":true`, `"redirect_uris":["`+botRedirect+`"]`, `"connected_users":1`,
		`"last_used_at":"`, `"logs_this_week":2`, `"joined_at":"`, `"action":"suspend_oauth_app"`,
		`"reason":"Spam bursts"`, `"action":"create_oauth_app"`,
		`"actor":{"display_name":"Token Reader","id":"`+admin.String()+`"}`)
	moderation("unsuspend", botID, adminCookie, `{"action":"unsuspend","reason":"Owner fixed the loop"}`, 204)
	g.check("unsuspended app's request", "GET", "/api/v1/me", "Bearer "+access, "", "", 200, "")
	g.tokens("unsuspended app's refresh", basic, url.Values{"grant_type": {"refresh_token"},
		"refresh_token": {refresh}})
	check("unsuspended app needs review again", "GET", apps+"/"+botID, adminCookie, "", 200,
		`"status":"needs_review"`)

	cliToken := g.issueFor(user, cliID, "logs:read")
	moderation("reject", cliID, adminCookie, `{"action":"reject","reason":"Impersonates Tadoku"}`, 204)
	g.check("rejected app's token", "GET", "/api/v1/me", bearer(cliToken), "", "", 401, "")
	var live int
	if err := api.db.Pool.QueryRow(t.Context(), `select
			(select count(*) from oauth_grants where tenant = $1 and app_id = $2 and state = 'active')
			+ (select count(*)
				from oauth_tokens
				join oauth_grants
					on oauth_grants.tenant = oauth_tokens.tenant
					and oauth_grants.id = oauth_tokens.grant_id
				where oauth_tokens.tenant = $1
					and oauth_grants.app_id = $2
					and oauth_tokens.revoked_at is null)`,
		g.key.String(), cliID).Scan(&live); err != nil || live != 0 {
		t.Errorf("rejection left %d live grants and tokens, err=%v", live, err)
	}
	moderation("unsuspend a rejected app", cliID, adminCookie, `{"action":"unsuspend","reason":"Oops"}`, 409,
		`"error":"app_status_changed"`)
	g.account("rejected app's sign-in", "GET", authorization+"?query="+url.QueryEscape(loopback), userCookie, "", 400,
		`"code":"app_not_active"`)

	moderation("delete without a reason", botID, adminCookie, `{"action":"delete"}`, 400)
	moderation("delete", botID, adminCookie, `{"action":"delete","reason":"Abandoned"}`, 204)
	check("deleted app", "GET", apps+"/"+botID, adminCookie, "", 404)
	g.check("deleted app's token", "GET", "/api/v1/me", "Bearer "+access, "", "", 401, "")
	var kept int
	if err := api.db.Pool.QueryRow(t.Context(), `select count(*)
		from logs
		where tenant = $1
			and user_id = $2
			and app_id is null`, g.key.String(), user).Scan(&kept); err != nil || kept != 3 {
		t.Errorf("deleting the app kept %d of its 3 logs, err=%v", kept, err)
	}

	var audited int
	if err := api.db.Pool.QueryRow(t.Context(), `select count(*)
		from moderation_audit_log
		where tenant = $1
			and user_id = $2
			and target_user_id = $3
			and metadata->>'app_id' in ($4, $5)
			and (action, coalesce(description, '')) in (
				('approve_oauth_app', ''),
				('suspend_oauth_app', 'Spam bursts'),
				('unsuspend_oauth_app', 'Owner fixed the loop'),
				('reject_oauth_app', 'Impersonates Tadoku'),
				('delete_oauth_app', 'Abandoned')
			)`, g.key.String(), admin, owner, botID, cliID).Scan(&audited); err != nil || audited != 5 {
		t.Errorf("audited %d of 5 administrator actions, err=%v", audited, err)
	}
}

// TestOAuthRejectWaitsForGrantWriters rejects an app while another transaction holds the lock on one of its grants
// and issues a token in it, as a refresh does: once that transaction commits, the rejection revokes the new token too.
func TestOAuthRejectWaitsForGrantWriters(t *testing.T) {
	g := startOAuthGateway(t)
	admin, owner, user := g.user(true), g.user(true), g.user(true)
	g.relate("admins", admin)
	adminCookie, ownerCookie := g.signIn(admin), g.signIn(owner)
	g.account("app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"CLI","scopes":["logs:read"],"server":false,"redirect_uris":[]}`, 201)
	cliID, _ := g.clientID("CLI")
	g.issueFor(user, cliID, "logs:read")

	ctx := t.Context()
	holder, err := api.db.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holder.Rollback(context.Background()) }()
	var grantID string
	if err := holder.QueryRow(ctx, `select id
		from oauth_grants
		where tenant = $1
			and app_id = $2
			and state = 'active'
		for update`, g.key.String(), cliID).Scan(&grantID); err != nil {
		t.Fatal(err)
	}
	if _, err := holder.Exec(ctx, `insert into oauth_tokens (tenant, grant_id, lineage_id, kind, token_hash, scopes,
			expires_at)
		values ($1, $2, gen_random_uuid(), 'access', encode(sha256(gen_random_uuid()::text::bytea), 'hex'),
			'{logs:read}', now() + interval '1 hour')`, g.key.String(), grantID); err != nil {
		t.Fatal(err)
	}

	done := make(chan struct{})
	go func() {
		defer close(done)
		g.account("reject", "POST", "/api/internal/profile/oauth-apps/"+cliID+"/moderation", adminCookie,
			`{"action":"reject","reason":"Impersonates Tadoku"}`, 204)
	}()
	for deadline := time.Now().Add(5 * time.Second); ; time.Sleep(10 * time.Millisecond) {
		var waiting bool
		if err := api.db.Pool.QueryRow(ctx, `select exists (
				select 1
				from pg_stat_activity
				where wait_event_type = 'Lock'
					and query like '%RevokeAppGrants%'
			)`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
		if time.Now().After(deadline) {
			t.Fatal("the rejection never waited for the grant lock")
		}
	}
	if err := holder.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	<-done

	var live int
	if err := api.db.Pool.QueryRow(ctx, `select
			(select count(*) from oauth_grants where tenant = $1 and app_id = $2 and state = 'active')
			+ (select count(*)
				from oauth_tokens
				join oauth_grants
					on oauth_grants.tenant = oauth_tokens.tenant
					and oauth_grants.id = oauth_tokens.grant_id
				where oauth_tokens.tenant = $1
					and oauth_grants.app_id = $2
					and oauth_tokens.revoked_at is null)`,
		g.key.String(), cliID).Scan(&live); err != nil || live != 0 {
		t.Errorf("rejection left %d live grants and tokens, err=%v", live, err)
	}
}

// seedAppLogs adds three of user's logs that appID created: two this week and one eight days ago.
func seedAppLogs(t *testing.T, g *oauthGateway, appID string, user uuid.UUID) {
	t.Helper()
	_, err := api.db.Pool.Exec(t.Context(), `insert into logs (tenant, id, user_id, language_code, log_activity_id,
			unit_key, amount, modifier, computed_score, eligible_official_leaderboard, created_at, updated_at, app_id)
		select $1, gen_random_uuid(), $2, 'jpn', 1, 'pages', 1, 1, 1, false, at, at, $3
		from unnest(array[now(), now() - interval '1 day', now() - interval '8 days']) as at`,
		g.key.String(), user, appID)
	if err != nil {
		t.Fatal(err)
	}
}
