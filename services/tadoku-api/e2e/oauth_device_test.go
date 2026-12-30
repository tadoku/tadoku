package e2e_test

import (
	"context"
	"crypto/sha256"
	"encoding/json"
	"fmt"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"golang.org/x/oauth2"
)

const devicePath = "/api/internal/identity/oauth/device"

// TestOAuthDeviceGrant runs device sign-ins through Oathkeeper in a branch tenant: threat-model rules
// 10, 11 and 13 for the device endpoints, the code entry and consent the device page uses, and the oauth-apps flag of
// the app's owner.
func TestOAuthDeviceGrant(t *testing.T) {
	g := startOAuthGateway(t)
	owner, user, guesser, banned, flagOff := g.user(true), g.user(true), g.user(true), g.user(true), g.user(false)
	g.relate("banned", banned)
	ownerCookie, userCookie, guesserCookie := g.signIn(owner), g.signIn(user), g.signIn(guesser)
	bannedCookie := g.signIn(banned)
	g.account("bot without redirect URLs", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Bot","scopes":["profile:read","logs:read"],"server":true,"redirect_uris":[]}`, 201)
	g.account("hidden owner's app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Hidden","scopes":["profile:read"],"server":false,"redirect_uris":[]}`, 201)
	botID, bot := g.clientID("Bot")
	g.account("another bot", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Other bot","scopes":["profile:read"],"server":true,"redirect_uris":[]}`, 201)
	hiddenID, hidden := g.clientID("Hidden")
	otherID, other := g.clientID("Other bot")
	setSecret(t, botID)
	setSecret(t, otherID)
	if _, err := api.db.Pool.Exec(t.Context(), "update oauth_apps set owner_user_id = $2 where id = $1", hiddenID,
		flagOff); err != nil {
		t.Fatal(err)
	}
	basic := http.Header{"Authorization": {"Basic " + basicCredentials(bot, knownSecret)}}

	device := &oauth2.Config{
		ClientID:     bot,
		ClientSecret: knownSecret,
		Endpoint: oauth2.Endpoint{
			DeviceAuthURL: gatewayIssuer + "/oauth/device_authorization",
			TokenURL:      gatewayIssuer + "/oauth/token",
			AuthStyle:     oauth2.AuthStyleInHeader,
		},
		Scopes: []string{"profile:read"},
	}
	browser := &http.Client{Timeout: 3 * time.Second, Transport: branchTransport{g.proxyURL}}
	ctx := context.WithValue(t.Context(), oauth2.HTTPClient, browser)
	start := func(name string) *oauth2.DeviceAuthResponse {
		t.Helper()
		started, err := device.DeviceAuth(ctx, oauth2.SetAuthURLParam("client_secret", knownSecret))
		if err != nil {
			t.Fatalf("%s: %v", name, err)
		}
		return started
	}

	poll := func(name, deviceCode string, want int, wantBody ...string) string {
		t.Helper()
		form := url.Values{
			"grant_type":  {"urn:ietf:params:oauth:grant-type:device_code"},
			"device_code": {deviceCode},
		}
		_, body := g.tokenBody(name, "", basic, form.Encode(), want, wantBody...)
		return body
	}

	lastPoll := func(deviceCode string, seconds int) {
		t.Helper()
		_, err := api.db.Pool.Exec(t.Context(), `update oauth_device_codes
			set last_polled_at = last_polled_at - make_interval(secs => $3)
			where tenant = $1
				and device_code_hash = encode(sha256(convert_to($2, 'UTF8')), 'hex')`,
			g.key.String(), deviceCode, seconds)
		if err != nil {
			t.Fatal(err)
		}
	}

	entered := func(code string) string { return strings.ToLower(strings.ReplaceAll(code, "-", " ")) }

	decide := func(name, cookie, code string, allow bool, want int, wantBody ...string) {
		t.Helper()
		body, _ := json.Marshal(map[string]any{"user_code": code, "allow": allow})
		g.account(name, "POST", devicePath, cookie, string(body), want, wantBody...)
	}
	find := func(name, cookie, code string, want int, wantBody ...string) *http.Response {
		t.Helper()
		response, _ := g.account(name, "GET", devicePath+"?user_code="+url.QueryEscape(code), cookie, "", want,
			wantBody...)
		return response
	}

	g.protocolRequest("scope the app may not ask", "/oauth/device_authorization", basic, "scope=logs:write", 400,
		`"error":"invalid_scope"`)
	g.protocolRequest("repeated scope parameter", "/oauth/device_authorization", basic,
		"scope=profile:read&scope=logs:read", 400, `"error":"invalid_request"`)
	g.protocolRequest("rule 6: no secret", "/oauth/device_authorization", nil, "scope=profile:read&client_id="+bot,
		401, `"error":"invalid_client"`)
	g.protocolRequest("flag off for the owner", "/oauth/device_authorization", nil,
		"scope=profile:read&client_id="+hidden, 404)

	allowed := start("start")
	var stored int
	if err := api.db.Pool.QueryRow(t.Context(), `select count(*)
		from oauth_device_codes
		where tenant = $1
			and device_code_hash = encode(sha256(convert_to($2, 'UTF8')), 'hex')
			and user_code = $3
			and user_code ~ '^[BCDFGHJKLMNPQRSTVWXYZ]{8}$'`, g.key.String(), allowed.DeviceCode,
		strings.ReplaceAll(allowed.UserCode, "-", "")).Scan(&stored); err != nil || stored != 1 {
		t.Errorf("rule 10: device code stored hashed with a user code of 8 letters without vowels: %d rows (err %v), "+
			"want 1", stored, err)
	}
	poll("rule 11: before an answer", allowed.DeviceCode, 400, `"error":"authorization_pending"`)
	poll("rule 11: too fast", allowed.DeviceCode, 400, `"error":"slow_down"`)
	lastPoll(allowed.DeviceCode, 6)
	poll("rule 11: sooner than the raised interval", allowed.DeviceCode, 400, `"error":"slow_down"`)
	lastPoll(allowed.DeviceCode, 16)
	poll("rule 11: after the raised interval", allowed.DeviceCode, 400, `"error":"authorization_pending"`)
	lastPoll(allowed.DeviceCode, 14)
	poll("rule 11: jitter under a second", allowed.DeviceCode, 400, `"error":"authorization_pending"`)

	find("lowercase code with a space", userCookie, entered(allowed.UserCode), 200, `"app_name":"Bot"`,
		`"scopes":["profile:read"]`)
	decide("banned account allows", bannedCookie, allowed.UserCode, true, 403, `"code":"banned_account"`)
	decide("allow", userCookie, allowed.UserCode, true, 204)
	find("answered code", userCookie, allowed.UserCode, 409, `"code":"device_code_used"`)
	lastPoll(allowed.DeviceCode, 30)
	issued, err := device.DeviceAccessToken(ctx, allowed)
	if err != nil {
		t.Fatalf("tokens after allow: %v", err)
	}
	g.check("device token", "GET", "/api/v1/me", "Bearer "+issued.AccessToken, "", "", 200,
		`"id":"`+user.String()+`"`)
	lastPoll(allowed.DeviceCode, 30)
	poll("redeemed device code", allowed.DeviceCode, 400, `"error":"invalid_grant"`)

	raced := start("start to race a grant writer")
	decide("allow to race", userCookie, raced.UserCode, true, 204)
	pollWaitsOnGrantOnly(t, g, basic, raced.DeviceCode)

	denied := start("start to deny")
	otherBasic := http.Header{"Authorization": {"Basic " + basicCredentials(other, knownSecret)}}
	otherPoll := url.Values{
		"grant_type":  {"urn:ietf:params:oauth:grant-type:device_code"},
		"device_code": {denied.DeviceCode},
	}
	g.tokenBody("another app polls the code", "", otherBasic, otherPoll.Encode(), 400, `"error":"invalid_grant"`)
	decide("deny", userCookie, denied.UserCode, false, 204)
	poll("rule 11: after denial", denied.DeviceCode, 400, `"error":"access_denied"`)

	expired := start("start to expire")
	if _, err := api.db.Pool.Exec(t.Context(), `update oauth_device_codes
		set expires_at = now() - interval '1 second'
		where tenant = $1
			and user_code = $2`, g.key.String(), strings.ReplaceAll(expired.UserCode, "-", "")); err != nil {
		t.Fatal(err)
	}
	find("rule 10: expired user code", userCookie, expired.UserCode, 400, `"code":"device_code_expired"`)
	poll("rule 11: after expiry", expired.DeviceCode, 400, `"error":"expired_token"`)
	poll("unknown device code", "unknown", 400, `"error":"invalid_grant"`)

	waiting := start("start to guess")
	for _, guess := range []string{"BBBB-BBBB", "bcdf", "AEIO-UAEI", "BBBB-BBBC", "BBBB-BBBD", "BBBB-BBBF",
		"BBBB-BBBG", "BBBB-BBBH", "BBBB-BBBJ", "BBBB-BBBK"} {
		find("rule 10: wrong code "+guess, guesserCookie, guess, 400, `"code":"device_code_invalid"`)
	}
	throttled := find("rule 10: eleventh entry, even the right code", guesserCookie, waiting.UserCode, 429,
		`"code":"throttled"`)
	if throttled.Header.Get("Retry-After") == "" {
		t.Error("rule 10: throttled entry has no Retry-After")
	}
	decide("rule 10: throttled answer", guesserCookie, waiting.UserCode, true, 429, `"code":"throttled"`)
	find("another user still enters codes", userCookie, waiting.UserCode, 200, `"app_name":"Bot"`)

	var consents, denials int
	err = api.db.Pool.QueryRow(t.Context(), `select
			count(*) filter (where action = 'grant_oauth_consent'),
			count(*) filter (where action = 'deny_oauth_consent')
		from moderation_audit_log
		where tenant = $1`, g.key.String()).Scan(&consents, &denials)
	if err != nil || consents != 2 || denials != 1 {
		t.Errorf("audited consents=%d denials=%d err=%v, want 2 and 1", consents, denials, err)
	}

	disconnected := start("start, then disconnect")
	decide("allow before disconnecting", userCookie, disconnected.UserCode, true, 204)
	g.account("disconnect", "DELETE", "/api/internal/identity/oauth/connections/"+botID, userCookie, "",
		204)
	poll("rule 12: a code allowed for a removed connection", disconnected.DeviceCode, 400, `"error":"invalid_grant"`)
}

// pollWaitsOnGrantOnly proves that a poll for an approved device code takes the grant lock before the device code's,
// the order every writer of a grant's rows uses: while another transaction holds the grant, the waiting poll holds no
// lock on the device code, so deleting the grant, which cascades to the code, cannot deadlock with it.
func pollWaitsOnGrantOnly(t *testing.T, g *oauthGateway, basic http.Header, deviceCode string) {
	t.Helper()
	ctx := t.Context()
	hash := fmt.Sprintf("%x", sha256.Sum256([]byte(deviceCode)))
	holder, err := api.db.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = holder.Rollback(context.Background()) }()
	if _, err := holder.Exec(ctx, `select 1
		from oauth_grants
		where tenant = $1
			and id = (select grant_id from oauth_device_codes where tenant = $1 and device_code_hash = $2)
		for update`, g.key.String(), hash); err != nil {
		t.Fatal(err)
	}

	form := url.Values{"grant_type": {"urn:ietf:params:oauth:grant-type:device_code"}, "device_code": {deviceCode}}
	request, err := http.NewRequestWithContext(ctx, "POST", gatewayIssuer+"/oauth/token",
		strings.NewReader(form.Encode()))
	if err != nil {
		t.Fatal(err)
	}
	request.Header = basic.Clone()
	request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
	status := make(chan int, 1)
	go func() {
		response, err := (&http.Client{Timeout: 10 * time.Second, Transport: branchTransport{g.proxyURL}}).Do(request)
		if err != nil {
			status <- 0
			return
		}
		_ = response.Body.Close()
		status <- response.StatusCode
	}()

	waiting := false
	for range 100 {
		if err := api.db.Pool.QueryRow(ctx, `select count(*) > 0
			from pg_stat_activity
			where wait_event_type = 'Lock'
				and query ilike '%oauth_grants%'`).Scan(&waiting); err != nil {
			t.Fatal(err)
		}
		if waiting {
			break
		}
		time.Sleep(20 * time.Millisecond)
	}
	if !waiting {
		t.Fatal("the poll never waited for the grant lock")
	}
	free, err := api.db.Pool.Begin(ctx)
	if err != nil {
		t.Fatal(err)
	}
	defer func() { _ = free.Rollback(context.Background()) }()
	if _, err := free.Exec(ctx, `select 1
		from oauth_device_codes
		where tenant = $1
			and device_code_hash = $2
		for update nowait`, g.key.String(), hash); err != nil {
		t.Errorf("the poll waiting for the grant already locks the device code: %v", err)
	}
	_ = free.Rollback(ctx)
	_ = holder.Rollback(ctx)
	if got := <-status; got != http.StatusOK {
		t.Errorf("poll after the grant writer: status %d, want 200", got)
	}
}

// TestOAuthLogAttributionConsent uses both sign-in flows and an existing connection through Oathkeeper.
func TestOAuthLogAttributionConsent(t *testing.T) {
	g := startOAuthGateway(t)
	owner, user := g.signIn(g.user(true)), g.signIn(g.user(true))
	const apps = "/api/internal/identity/oauth/apps"
	const connections = "/api/internal/identity/oauth/connections"
	const settings = `"scopes":["logs:read","logs:write"],"redirect_uris":[]`
	g.account("register privately", "POST", apps, owner, `{"name":"Reader","server":false,`+settings+`}`, 201)
	id, client := g.clientID("Reader")
	optIn := connections + "/" + id + "/log-attribution"
	write := authorizeQuery(client, gatewayCodePage, "logs:write")
	allow := fmt.Sprintf(`{"query":%q,"allow":true,"allow_log_attribution":true}`, write)
	g.account("private app cannot preselect credit", "POST", authorization, user, allow, 200)
	g.account("cannot opt in to a private app", "PUT", optIn, user, "", 404)
	g.account("publish", "PUT", apps+"/"+id, owner, `{"publish":true,`+settings+`}`, 200)
	g.account("publication leaves existing users alone", "GET", connections, user, "", 200, `"log_attribution":false`)
	g.account("automatic approval", "POST", authorization, user, fmt.Sprintf(`{"query":%q,"allow":true}`, write), 200)
	g.account("still private", "GET", connections, user, "", 200, `"log_attribution":false`)
	g.account("owner cannot opt in for a user", "PUT", optIn, owner, "", 404)
	g.account("agree in Connected apps", "PUT", optIn, user, "", 204)
	g.account("agreed", "GET", connections, user, "", 200, `"log_attribution":true`)
	g.account("disconnect", "DELETE", connections+"/"+id, user, "", 204)
	g.account("old client without disclosure", "POST", authorization, user,
		fmt.Sprintf(`{"query":%q,"allow":true}`, write), 200)
	g.account("fresh grant needs consent", "GET", connections, user, "", 200, `"log_attribution":false`)
	g.account("disconnect again", "DELETE", connections+"/"+id, user, "", 204)
	g.account("agree at authorization", "POST", authorization, user, allow, 200)
	g.account("authorization saved credit", "GET", connections, user, "", 200, `"log_attribution":true`)
	checkDeviceAttribution(t, g, client, optIn)
	checkAttributionAudit(t, g, id)

	g.account("drop write access", "PUT", apps+"/"+id, owner,
		`{"scopes":["logs:read"],"redirect_uris":[]}`, 200)
	read := authorizeQuery(client, gatewayCodePage, "logs:read")
	g.account("narrow the grant", "POST", authorization, user, fmt.Sprintf(`{"query":%q,"allow":true}`, read), 200)
	g.account("restore app scope", "PUT", apps+"/"+id, owner, `{`+settings+`}`, 200)
	g.account("restore write without credit", "POST", authorization, user,
		fmt.Sprintf(`{"query":%q,"allow":true}`, write), 200)
	g.account("old consent expired with write access", "GET", connections, user, "", 200, `"log_attribution":false`)
}

func checkAttributionAudit(t *testing.T, g *oauthGateway, id string) {
	t.Helper()
	var audited int
	err := api.db.Pool.QueryRow(t.Context(), `select count(distinct metadata->>'grant_id')
		from moderation_audit_log
		where tenant = $1
			and action = 'grant_oauth_consent'
			and metadata->>'app_id' = $2
			and metadata->>'log_attribution' = 'true'`, g.key.String(), id).Scan(&audited)
	if err != nil || audited != 2 {
		t.Errorf("audited opt-ins across authorization and device grants = %d, err=%v, want 2", audited, err)
	}
}

func checkDeviceAttribution(t *testing.T, g *oauthGateway, client, optIn string) {
	t.Helper()
	user := g.signIn(g.user(true))
	ctx := context.WithValue(t.Context(), oauth2.HTTPClient, &http.Client{
		Timeout: 3 * time.Second, Transport: branchTransport{g.proxyURL},
	})
	for _, scope := range []string{"logs:read", "logs:write"} {
		config := oauth2.Config{
			ClientID: client, Scopes: []string{scope},
			Endpoint: oauth2.Endpoint{DeviceAuthURL: gatewayIssuer + "/oauth/device_authorization"},
		}
		device, err := config.DeviceAuth(ctx)
		if err != nil {
			t.Fatal(err)
		}
		g.account("agree on device", "POST", devicePath, user,
			fmt.Sprintf(`{"user_code":%q,"allow":true,"allow_log_attribution":true}`, device.UserCode), 204)
		if scope == "logs:read" {
			g.account("read grant cannot opt in", "PUT", optIn, user, "", 404)
		}
	}
	g.account("device saved credit", "GET", "/api/internal/identity/oauth/connections", user, "", 200,
		`"log_attribution":true`)
}
