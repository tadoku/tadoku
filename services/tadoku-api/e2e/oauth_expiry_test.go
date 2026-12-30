package e2e_test

import (
	"context"
	"net/http"
	"net/url"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/app/worker"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"golang.org/x/oauth2"
)

// Run the branch worker through startup maintenance. Only its clock moves, even during a refresh.
func runOAuthExpiry(t *testing.T, key tenant.Key, now time.Time) {
	t.Helper()
	serialtest.Require(t, "a worker outside a scenario")
	scope, err := jobqueue.OnlyTenant(key)
	if err != nil {
		t.Fatal(err)
	}
	app, err := worker.NewApplication(workerDependencies(t, api.db.AppPool), worker.Config{
		Scope: scope, Concurrency: 1, ShutdownTimeout: time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}

	ctx, cancel := context.WithCancel(timex.WithClock(t.Context(), timex.NewClock(now)))
	done := make(chan error, 1)
	go func() { done <- app.Run(ctx) }()
	defer func() {
		cancel()
		if err := <-done; err != nil {
			t.Error(err)
		}
	}()
	for deadline := time.Now().Add(10 * time.Second); !app.Ready(); time.Sleep(10 * time.Millisecond) {
		if time.Now().After(deadline) {
			t.Fatal("worker did not finish startup maintenance")
		}
	}
}

func TestOAuthExpiryBatches(t *testing.T) {
	resetIdentity(t)
	key, err := tenant.Parse(identityBranchA)
	if err != nil {
		t.Fatal(err)
	}
	cutoff := fixtureInstant.Add(-28 * 24 * time.Hour)
	_, err = api.db.Pool.Exec(t.Context(), `with apps as (
			insert into oauth_apps (tenant, owner_user_id, name, client_id, scopes)
			select tenant, user_id, 'CLI', 'expiry', '{profile:read}'
			from accounts
			where tenant in ($1, $2)
			returning tenant, owner_user_id, id
		), grants as (
			insert into oauth_grants (tenant, user_id, app_id, scopes)
			select tenant, owner_user_id, id, '{profile:read}'
			from apps
			returning tenant, id, app_id
		), deadlines (suffix, expiry) as (
			values ('B', $3::timestamptz - interval '1 second'), ('C', $3),
				('D', $3 + interval '1 second'), ('F', $3 + interval '29 days')
		), codes as (
			insert into oauth_authorization_codes
				(tenant, code_hash, grant_id, redirect_uri, code_challenge, scopes, expires_at)
			select tenant, repeat(lower(suffix), 64), id, 'https://example.test', repeat('x', 43), '{}', expiry
			from grants
			cross join deadlines
		), devices as (
			insert into oauth_device_codes (tenant, device_code_hash, user_code, app_id, scopes, expires_at)
			select tenant, repeat(lower(suffix), 64), repeat(suffix, 8), app_id, '{}', expiry
			from grants
			cross join deadlines
		)
		insert into oauth_tokens (tenant, grant_id, lineage_id, kind, token_hash, scopes, expires_at)
		select tenant, id, id, 'access', repeat(lower(suffix), 64), '{}'::text[], expiry
		from grants
		cross join deadlines
		union all
		select tenant, id, id, 'access', lpad(n::text, 64, '0'), '{}', $3 - interval '1 day'
		from grants
		cross join generate_series(1, 100) as n`, identityBranchA, identityBranchB, cutoff)
	if err != nil {
		t.Fatal(err)
	}

	check := func(branch string, oldTokens, oldCodes int) {
		t.Helper()
		var got [6]int
		err := api.db.Pool.QueryRow(t.Context(), `select
				(select count(*) from oauth_tokens where tenant = $1 and expires_at < $2),
				(select count(*) from oauth_authorization_codes where tenant = $1 and expires_at < $2),
				(select count(*) from oauth_device_codes where tenant = $1 and expires_at < $2),
				(select count(*) from oauth_tokens where tenant = $1 and expires_at >= $2),
				(select count(*) from oauth_authorization_codes where tenant = $1 and expires_at >= $2),
				(select count(*) from oauth_device_codes where tenant = $1 and expires_at >= $2)`,
			branch, cutoff).Scan(&got[0], &got[1], &got[2], &got[3], &got[4], &got[5])
		if err != nil {
			t.Fatal(err)
		}
		if want := [6]int{oldTokens, oldCodes, oldCodes, 3, 3, 3}; got != want {
			t.Errorf("%s old then retained tokens, authorization and device codes = %v, want %v", branch, got, want)
		}
	}
	check(identityBranchA, 101, 1)
	runOAuthExpiry(t, key, fixtureInstant)
	check(identityBranchA, 1, 0)
	runOAuthExpiry(t, key, fixtureInstant)
	check(identityBranchA, 0, 0)
	check(identityBranchB, 101, 1)
}

func TestOAuthExpiryRevocationAndReplay(t *testing.T) {
	g := startOAuthGateway(t)
	g.account("CLI", "POST", "/api/internal/identity/oauth/apps", g.signIn(g.user(true)),
		`{"name":"CLI","scopes":["profile:read"],"server":false,"redirect_uris":[]}`, 201)
	_, cli := g.clientID("CLI")
	cookie := g.signIn(g.user(true))
	connect := func() (url.Values, string, string) {
		t.Helper()
		code := g.authorizationCode(cookie, cli, cliRedirect, "profile:read")
		form := url.Values{"grant_type": {"authorization_code"}, "code": {code}, "client_id": {cli},
			"redirect_uri": {cliRedirect}, "code_verifier": {rfc7636Verifier}}
		access, refresh := g.tokens("exchange", nil, form)
		return form, access, refresh
	}
	rotate := func(refresh string) (string, string) {
		t.Helper()
		return g.tokens("rotate", nil, url.Values{"grant_type": {"refresh_token"}, "client_id": {cli},
			"refresh_token": {refresh}})
	}
	revoke := func(name, token string) {
		t.Helper()
		g.revokeBody(name, nil, url.Values{"client_id": {cli}, "token": {token}}.Encode(), 200)
	}
	me := func(name, access string, want int) {
		t.Helper()
		g.check(name, "GET", "/api/v1/me", "Bearer "+access, "", "", want, "")
	}
	now := time.Now().UTC().Truncate(time.Second)
	age := func(form url.Values, access, refresh string, expiry time.Time) {
		t.Helper()
		tag, err := api.db.Pool.Exec(t.Context(), `with aged as (
				update oauth_authorization_codes
				set expires_at = $3
				where tenant = $1
					and code_hash = encode(sha256(convert_to($2, 'UTF8')), 'hex')
				returning tenant, lineage_id
			)
			update oauth_tokens as tok
			set expires_at = $3, created_at = $3::timestamptz - interval '90 days'
			from aged
			where tok.tenant = aged.tenant
				and tok.lineage_id = aged.lineage_id
				and tok.token_hash in (encode(sha256(convert_to($4, 'UTF8')), 'hex'),
					encode(sha256(convert_to($5, 'UTF8')), 'hex'))`,
			g.key.String(), form.Get("code"), expiry, access, refresh)
		if err != nil || tag.RowsAffected() != 2 {
			t.Fatalf("aging issued pair: %v, %v", tag, err)
		}
	}

	code, access, refresh := connect()
	current, _ := rotate(refresh)
	old := now.Add(-29 * 24 * time.Hour)
	age(code, access, refresh, old)
	other, original, older := connect()
	lastAccess, newest := rotate(older)
	age(other, original, older, old.Add(-24*time.Hour))
	age(other, lastAccess, newest, old)
	runOAuthExpiry(t, g.key, now)
	g.tokenBody("purged code replay", "", nil, code.Encode(), 400, `"error":"invalid_grant"`)
	me("purged code no longer revokes its lineage", current, 200)
	revoke("purged access token", access)
	me("purged access token no longer ends the grant", current, 200)
	revoke("purged refresh token", refresh)
	me("purged refresh token no longer ends the grant", current, 200)
	revoke("older of two expired refresh tokens", older)
	me("only the newest expired refresh remains", current, 200)
	revoke("newest expired refresh in another lineage", newest)
	me("retained refresh still ends the grant", current, 401)

	retained, first, previous := connect()
	rotated, _ := rotate(previous)
	age(retained, first, previous, now.Add(-28*24*time.Hour))
	_, sibling, _ := connect()
	runOAuthExpiry(t, g.key, now)
	g.tokenBody("retained code replay", "", nil, retained.Encode(), 400, `"error":"invalid_grant"`)
	me("retained code replay ends its lineage", rotated, 401)
	me("replay spares the sibling", sibling, 200)
	revoke("retained rotated refresh", previous)
	me("retained rotated refresh ends the grant", sibling, 401)
}

// TestOAuthExpiryDuringRefresh holds the active refresh at first use and locks one old access row in its lineage.
func TestOAuthExpiryDuringRefresh(t *testing.T) {
	g := startOAuthGateway(t)
	_, created := g.account("server app", "POST", "/api/internal/identity/oauth/apps", g.signIn(g.user(true)),
		`{"name":"Bot","scopes":["profile:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	_, bot := g.clientID("Bot")
	ctx := context.WithValue(t.Context(), oauth2.HTTPClient, &http.Client{
		Timeout: 10 * time.Second, Transport: branchTransport{g.proxyURL},
	})
	config := oauth2.Config{
		ClientID: bot, ClientSecret: clientSecret(t, created), RedirectURL: botRedirect,
		Endpoint: oauth2.Endpoint{TokenURL: gatewayIssuer + "/oauth/token", AuthStyle: oauth2.AuthStyleInHeader},
	}
	code := g.authorizationCode(g.signIn(g.user(true)), bot, botRedirect, "profile:read")
	token, err := config.Exchange(ctx, code, oauth2.VerifierOption(rfc7636Verifier))
	if err != nil {
		t.Fatal(err)
	}
	now := time.Now()
	_, err = api.db.Pool.Exec(ctx, `insert into oauth_tokens
			(tenant, grant_id, lineage_id, kind, token_hash, scopes, created_at, expires_at, revoked_at)
		select tenant, grant_id, lineage_id, 'access', repeat(suffix, 64), scopes, $2, $2, $2
		from oauth_tokens
		cross join (values ('a'), ('b')) as old(suffix)
		where tenant = $1
			and kind = 'refresh'`, g.key.String(), now.Add(-30*24*time.Hour))
	if err != nil {
		t.Fatal(err)
	}

	tx, err := api.db.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if _, err := tx.Exec(ctx, `select 1
		from oauth_tokens
		where tenant = $1
			and (kind = 'refresh' or token_hash = repeat('a', 64))
		for update`, g.key.String()); err != nil {
		_ = tx.Rollback(context.Background())
		t.Fatal(err)
	}
	token.Expiry = now.Add(-time.Minute)
	done := make(chan struct{})
	var next *oauth2.Token
	var refreshErr error
	go func() {
		defer close(done)
		next, refreshErr = config.TokenSource(ctx, token).Token()
	}()
	defer func() {
		_ = tx.Rollback(context.Background())
		<-done
	}()
	waitForLockWaiters(t, 1, nil)
	runOAuthExpiry(t, g.key, now)
	var remaining string
	err = api.db.Pool.QueryRow(ctx, `select string_agg(left(token_hash, 1), '')
		from oauth_tokens
		where tenant = $1
			and expires_at < $2`, g.key.String(), now).Scan(&remaining)
	if err != nil || remaining != "a" {
		t.Errorf("old tokens during rotation = %q, want just the locked row a: %v", remaining, err)
	}
	if err := tx.Commit(ctx); err != nil {
		t.Fatal(err)
	}
	<-done
	if refreshErr != nil || next.RefreshToken == token.RefreshToken {
		t.Fatalf("concurrent refresh did not rotate: %v", refreshErr)
	}
	runOAuthExpiry(t, g.key, now)
	var old int
	err = api.db.Pool.QueryRow(ctx, `select count(*)
		from oauth_tokens
		where tenant = $1
			and expires_at < $2`, g.key.String(), now).Scan(&old)
	if err != nil || old != 0 {
		t.Errorf("old rows after releasing the lock = %d, want 0: %v", old, err)
	}
	g.check("refreshed during cleanup", "GET", "/api/v1/me", "Bearer "+next.AccessToken, "", "", 200, "")
}
