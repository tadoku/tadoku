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

// Run one maintenance pass for the branch with the worker clock fixed at fixtureInstant.
func runOAuthExpiry(t *testing.T, key tenant.Key) {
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

	ctx, cancel := context.WithCancel(timex.WithClock(t.Context(), timex.NewClock(fixtureInstant)))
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
		), deadlines (n, expiry) as (
			values (101, $3::timestamptz - interval '1 second'), (102, $3),
				(103, $3 + interval '1 second'), (104, $3 + interval '29 days')
			union all
			select n, $3 - interval '1 day'
			from generate_series(1, 100) as n
		), credentials as (
			select tenant, id, app_id, expiry, lpad(n::text, 64, '0') as hash,
				translate(lpad(n::text, 8, '0'), '0123456789', 'BCDFGHJKLM') as user_code
			from grants
			cross join deadlines
		), codes as (
			insert into oauth_authorization_codes
				(tenant, code_hash, grant_id, redirect_uri, code_challenge, scopes, expires_at)
			select tenant, hash, id, 'https://example.test', repeat('x', 43), '{}', expiry
			from credentials
		), devices as (
			insert into oauth_device_codes (tenant, device_code_hash, user_code, app_id, scopes, expires_at)
			select tenant, hash, user_code, app_id, '{}', expiry
			from credentials
		)
		insert into oauth_tokens (tenant, grant_id, lineage_id, kind, token_hash, scopes, expires_at)
		select tenant, id, id, 'access', hash, '{}', expiry
		from credentials`, identityBranchA, identityBranchB, cutoff)
	if err != nil {
		t.Fatal(err)
	}

	check := func(branch string, old int) {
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
		if want := [6]int{old, old, old, 3, 3, 3}; got != want {
			t.Errorf("%s old then retained tokens, authorization and device codes = %v, want %v", branch, got, want)
		}
	}
	check(identityBranchA, 101)
	runOAuthExpiry(t, key)
	check(identityBranchA, 1)
	runOAuthExpiry(t, key)
	check(identityBranchA, 0)
	check(identityBranchB, 101)
}

func expiryClient(t *testing.T, g *oauthGateway) (context.Context, *oauth2.Config) {
	t.Helper()
	g.account("CLI", "POST", "/api/internal/identity/oauth/apps", g.signIn(g.user(true)),
		`{"name":"CLI","scopes":["profile:read"],"server":false,"redirect_uris":[]}`, 201)
	_, cli := g.clientID("CLI")
	ctx := context.WithValue(t.Context(), oauth2.HTTPClient, &http.Client{
		Timeout: 10 * time.Second, Transport: branchTransport{g.proxyURL},
	})
	return ctx, &oauth2.Config{
		ClientID: cli, RedirectURL: cliRedirect,
		Endpoint: oauth2.Endpoint{TokenURL: gatewayIssuer + "/oauth/token", AuthStyle: oauth2.AuthStyleInParams},
	}
}

func purgeOAuthCredentials(t *testing.T, g *oauthGateway, now time.Time) {
	t.Helper()
	ctx := timex.WithClock(tenant.WithKey(t.Context(), g.key), timex.NewClock(now))
	if err := g.service.PurgeExpiredCredentials(ctx); err != nil {
		t.Fatal(err)
	}
}

func TestOAuthExpiryRevocationAndReplay(t *testing.T) {
	g := startOAuthGateway(t)
	ctx, config := expiryClient(t, g)
	cookie := g.signIn(g.user(true))
	now := time.Now().UTC().Truncate(time.Second)

	connect := func() (string, *oauth2.Token) {
		t.Helper()
		code := g.authorizationCode(cookie, config.ClientID, cliRedirect, "profile:read")
		token, err := config.Exchange(ctx, code, oauth2.VerifierOption(rfc7636Verifier))
		if err != nil {
			t.Fatal(err)
		}
		return code, token
	}
	rotate := func(token *oauth2.Token) *oauth2.Token {
		t.Helper()
		token.Expiry = now.Add(-time.Minute)
		next, err := config.TokenSource(ctx, token).Token()
		if err != nil {
			t.Fatal(err)
		}
		return next
	}

	replay := func(name, code string) {
		t.Helper()
		form := url.Values{"grant_type": {"authorization_code"}, "code": {code}, "client_id": {config.ClientID},
			"redirect_uri": {cliRedirect}, "code_verifier": {rfc7636Verifier}}
		g.token(name, "", "", form, 400, `"error":"invalid_grant"`)
	}
	revoke := func(name, token string) {
		t.Helper()
		g.revokeBody(name, nil, url.Values{"client_id": {config.ClientID}, "token": {token}}.Encode(), 200)
	}
	checkAccess := func(name string, token *oauth2.Token, want int) {
		t.Helper()
		me(t, g, name, oauth2.NewClient(ctx, oauth2.StaticTokenSource(token)), want)
	}

	age := func(code string, token *oauth2.Token, expiry time.Time) {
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
			g.key.String(), code, expiry, token.AccessToken, token.RefreshToken)
		if err != nil || tag.RowsAffected() != 2 {
			t.Fatalf("aging issued pair: %v, %v", tag, err)
		}
	}

	code, first := connect()
	current := rotate(first)
	old := now.Add(-29 * 24 * time.Hour)
	age(code, first, old)
	other, older := connect()
	newest := rotate(older)
	age(other, older, old.Add(-24*time.Hour))
	age(other, newest, old)
	purgeOAuthCredentials(t, g, now)

	replay("purged code replay", code)
	checkAccess("purged code no longer revokes its lineage", current, 200)
	revoke("purged access token", first.AccessToken)
	checkAccess("purged access token no longer ends the grant", current, 200)
	revoke("purged refresh token", first.RefreshToken)
	checkAccess("purged refresh token no longer ends the grant", current, 200)
	revoke("older of two expired refresh tokens", older.RefreshToken)
	checkAccess("only the newest expired refresh remains", current, 200)
	revoke("newest expired refresh in another lineage", newest.RefreshToken)
	checkAccess("retained refresh still ends the grant", current, 401)

	retained, previous := connect()
	rotated := rotate(previous)
	age(retained, previous, now.Add(-28*24*time.Hour))
	_, sibling := connect()
	purgeOAuthCredentials(t, g, now)

	replay("retained code replay", retained)
	checkAccess("retained code replay ends its lineage", rotated, 401)
	checkAccess("replay spares the sibling", sibling, 200)
	revoke("retained rotated refresh", previous.RefreshToken)
	checkAccess("retained rotated refresh ends the grant", sibling, 401)
}

// TestOAuthExpiryDuringRefresh holds the active refresh at first use and locks one old access row in its lineage.
func TestOAuthExpiryDuringRefresh(t *testing.T) {
	g := startOAuthGateway(t)
	ctx, config := expiryClient(t, g)
	code := g.authorizationCode(g.signIn(g.user(true)), config.ClientID, cliRedirect, "profile:read")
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
	purgeOAuthCredentials(t, g, now)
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

	purgeOAuthCredentials(t, g, now)
	var old int
	err = api.db.Pool.QueryRow(ctx, `select count(*)
		from oauth_tokens
		where tenant = $1
			and expires_at < $2`, g.key.String(), now).Scan(&old)
	if err != nil || old != 0 {
		t.Errorf("old rows after releasing the lock = %d, want 0: %v", old, err)
	}
	me(t, g, "refreshed during cleanup", oauth2.NewClient(ctx, oauth2.StaticTokenSource(next)), 200)
}
