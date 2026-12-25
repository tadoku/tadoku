package e2e_test

import (
	"encoding/json"
	"net/http"
	"slices"
	"testing"
	"time"
)

// recordedSignIn shows a null column as <null>.
type recordedSignIn struct {
	userID, method, browser, browserMajor, os, ip, userAgent string
}

func TestIdentitySignInsRecordEverySessionCreatingRequest(t *testing.T) {
	t.Parallel()
	s := newIdentityScenario(t)
	firefox := "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0"
	chromeOnIOS := "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 " +
		"(KHTML, like Gecko) CriOS/143.0.7499.92 Mobile/15E148 Safari/604.1"
	from := func(peer, forwarded, userAgent string) func(*http.Request) {
		return func(r *http.Request) {
			fromPeer(peer, forwarded)(r)
			if userAgent != "" {
				r.Header.Set("User-Agent", userAgent)
			}
		}
	}

	registration := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/registration",
		`{"email":"signer@example.test","display_name":"Signer","password":"Independent-653!"}`, "",
		from("203.0.113.9", "198.51.100.77", ""))
	requireIdentityStatus(t, registration, http.StatusCreated)
	var registered identitySessionView
	if err := json.Unmarshal(registration.Body.Bytes(), &registered); err != nil || registered.Account == nil {
		t.Fatalf("registration body %s: %v", registration.Body, err)
	}

	login := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login",
		`{"email":"reader@example.test","password":"Fixture-login-482!"}`, "",
		from("10.42.0.5", "2001:db8::7a1", firefox))
	requireIdentityStatus(t, login, http.StatusOK)

	refused := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login",
		`{"email":"reader@example.test","password":"Wrong-password-1!"}`, "",
		from("10.42.0.5", "2001:db8::7a2", firefox))
	requireIdentityStatus(t, refused, http.StatusUnauthorized)

	token := s.seedRecoveryToken(t, "identity-a", 'a', fixtureInstant.Add(time.Hour), nil)
	unparseablePeer := func(r *http.Request) {
		r.RemoteAddr = "pipe"
		r.Header.Set("User-Agent", chromeOnIOS)
	}
	recovered := s.identityRequest(t, api.handler, "identity-a", "GET", "/identity/recovery/"+token, "", "",
		unparseablePeer)
	requireIdentityStatus(t, recovered, http.StatusSeeOther)
	replayed := s.identityRequest(t, api.handler, "identity-a", "GET", "/identity/recovery/"+token, "", "",
		unparseablePeer)
	requireInvalidRecoveryLink(t, s, "identity-a", replayed, "")

	got := signIns(t, s.tenant(t, "identity-a").String())

	reader := scenarioCast[user].subject
	want := []recordedSignIn{
		{reader, "password", "firefox", "146", "linux", "2001:db8::7a1", firefox},
		{reader, "recovery_link", "chrome", "143", "ios", "<null>", chromeOnIOS},
		{registered.Account.ID, "registration", "other", "<null>", "other", "203.0.113.9", "<null>"},
	}
	if !slices.Equal(got, want) {
		t.Errorf("sign-ins = %+v, want %+v", got, want)
	}
}

func signIns(t *testing.T, tenantKey string) []recordedSignIn {
	t.Helper()

	rows, err := api.db.Pool.Query(t.Context(), `select user_id::text, method, browser,
			coalesce(browser_major_version::text, '<null>'), os, coalesce(host(ip_address), '<null>'),
			coalesce(user_agent, '<null>')
		from sign_ins
		where tenant = $1
		order by method`,
		tenantKey,
	)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()

	var got []recordedSignIn
	for rows.Next() {
		var row recordedSignIn
		err := rows.Scan(&row.userID, &row.method, &row.browser, &row.browserMajor, &row.os, &row.ip, &row.userAgent)
		if err != nil {
			t.Fatal(err)
		}
		got = append(got, row)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	return got
}
