package e2e_test

import (
	"encoding/json"
	"net/http"
	"net/http/httptest"
	"net/url"
	"strings"
	"testing"
	"time"
)

func TestIdentitySignInsJourney(t *testing.T) {
	t.Parallel()
	s := newScenario(t, "identity-a", "identity-b")
	admins := []string{"testdata/ScenarioIsolation/relationships.json"}
	s.seed(t, "identity-a", tenantSeed{relationships: admins})
	s.seed(t, "identity-b", tenantSeed{relationships: admins})

	const (
		firefox = "Mozilla/5.0 (X11; Linux x86_64; rv:146.0) Gecko/20100101 Firefox/146.0"
		chrome  = "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) " +
			"Chrome/143.0.0.0 Safari/537.36"
		safari = "Mozilla/5.0 (iPhone; CPU iPhone OS 19_1 like Mac OS X) AppleWebKit/605.1.15 (KHTML, like Gecko) " +
			"Version/19.1 Mobile/15E148 Safari/604.1"
		edge = "Mozilla/5.0 (Macintosh; Intel Mac OS X 10_15_7) AppleWebKit/537.36 (KHTML, like Gecko) " +
			"Chrome/142.0.0.0 Safari/537.36 Edg/142.0.0.0"
		login = `{"email":"signer@example.test","password":"Independent-653!"}`
	)
	device := func(peer, forwarded, userAgent string) func(*http.Request) {
		return func(r *http.Request) {
			fromPeer(peer, forwarded)(r)
			r.Header.Set("User-Agent", userAgent)
		}
	}
	at := func(minute int) time.Time { return fixtureInstant.Add(time.Duration(minute) * time.Minute) }

	s.clock.Set(at(1))
	registration := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/registration",
		`{"email":"signer@example.test","display_name":"Signer","password":"Independent-653!"}`, "",
		device("10.42.0.5", "203.0.113.9", firefox))
	requireIdentityStatus(t, registration, http.StatusCreated)
	var registered identitySessionView
	if err := json.Unmarshal(registration.Body.Bytes(), &registered); err != nil || registered.Account == nil {
		t.Fatalf("registration body %s: %v", registration.Body, err)
	}
	signer := registered.Account.ID
	signIns := "/profile/users/" + signer + "/sign-ins"
	seedNamesake(t, s.tenant(t, "identity-b").String(), signer)

	s.clock.Set(at(2))
	loggedIn := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login", login, "",
		device("10.42.0.6", "2001:db8::7a1", chrome))
	requireIdentityStatus(t, loggedIn, http.StatusOK)

	s.clock.Set(at(3))
	refused := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login",
		`{"email":"signer@example.test","password":"Wrong-password-1!"}`, "",
		device("10.42.0.7", "198.51.100.30", chrome))
	requireIdentityStatus(t, refused, http.StatusUnauthorized)

	s.clock.Set(at(4))
	requireRecoveryAccepted(t, recoverFromRole(t, s, "identity-a", "signer@example.test", "10.42.0.8", "198.51.100.31"))
	recovery := signInsRecoveryPath(t, s.tenant(t, "identity-a").String())
	s.clock.Set(at(5))
	recovered := s.identityRequest(t, api.handler, "identity-a", "GET", recovery, "", "",
		device("10.42.0.9", "198.51.100.32", safari))
	requireIdentityStatus(t, recovered, http.StatusSeeOther)
	s.clock.Set(at(6))
	replayed := s.identityRequest(t, api.handler, "identity-a", "GET", recovery, "", "",
		device("10.42.0.10", "198.51.100.33", safari))
	requireIdentityStatus(t, replayed, http.StatusBadRequest)

	recoveryRow := signInRow(at(5), "recovery_link", "safari", 19, "ios", "198.51.100.32", safari)
	passwordRow := signInRow(at(2), "password", "chrome", 143, "windows", "2001:db8::7a1", chrome)
	registrationRow := signInRow(at(1), "registration", "firefox", 146, "linux", "203.0.113.9", firefox)
	s.requireSignIns(t, "identity-a", signIns, recoveryRow, passwordRow, registrationRow)

	s.clock.Set(at(7))
	untrusted := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login", login, "",
		device("192.0.2.80", "198.51.100.34", edge))
	requireIdentityStatus(t, untrusted, http.StatusOK)
	untrustedRow := signInRow(at(7), "password", "edge", 142, "macos", "192.0.2.80", edge)
	s.requireSignIns(t, "identity-a", signIns, untrustedRow, recoveryRow, passwordRow, registrationRow)

	s.requireSignIns(t, "identity-b", signIns)

	deletion := httptest.NewRequest(http.MethodPost, "/profile/users/"+signer+"/account-deletion",
		strings.NewReader(`{"email":"signer@example.test","reason":"Owner confirmed by email"}`))
	deletion.Header.Set("Content-Type", "application/json")
	if response := s.serve(t, "identity-a", admin, deletion); response.Code != http.StatusAccepted {
		t.Fatalf("filing: status=%d body=%s, want 202", response.Code, response.Body)
	}
	s.runWorker(t, "identity-a")
	var remaining int
	err := api.db.Pool.QueryRow(t.Context(), `select count(*) from sign_ins where tenant = $1 and user_id = $2`,
		s.tenant(t, "identity-a").String(),
		signer,
	).Scan(&remaining)
	if err != nil || remaining != 0 {
		t.Fatalf("deleted account keeps %d sign-ins: %v", remaining, err)
	}
}

// seedNamesake gives tenantKey an account with userID, the ID another tenant's account has.
func seedNamesake(t *testing.T, tenantKey, userID string) {
	t.Helper()

	writeTenantRows(t, tenantKey, `with created as (
			insert into users (id, display_name, created_at, updated_at)
			values ($1, 'Namesake', '2026-01-04', '2026-01-04')
			returning tenant, id, created_at
		)
		insert into accounts (tenant, user_id, email, email_normalized, password_hash, created_at, updated_at)
		select created.tenant, created.id, 'namesake@example.test', 'namesake@example.test',
			'$2b$04$Kr8WFdLSHO4NBQGmsmwqMe.2VlUTBQIIIXxP6HTw2nPq4IhuQ/P1W', created.created_at, created.created_at
		from created`,
		userID,
	)
}

func signInRow(at time.Time, method, browser string, major int, os, ip, userAgent string) map[string]any {
	return map[string]any{
		"signed_in_at":          at.UTC().Format(time.RFC3339),
		"method":                method,
		"browser":               browser,
		"browser_major_version": major,
		"os":                    os,
		"ip_address":            ip,
		"user_agent":            userAgent,
	}
}

// requireSignIns reads path as the role's admin and requires exactly rows, newest first, on one page.
func (s *scenario) requireSignIns(t *testing.T, role, path string, rows ...map[string]any) {
	t.Helper()

	want, err := json.Marshal(map[string]any{
		"next_page_token": "",
		"sign_ins":        append([]map[string]any{}, rows...),
		"total_size":      len(rows),
	})
	if err != nil {
		t.Fatal(err)
	}

	response := s.serve(t, role, admin, httptest.NewRequest(http.MethodGet, path, nil))
	if response.Code != http.StatusOK || strings.TrimSpace(response.Body.String()) != string(want) {
		t.Fatalf("%s sign-ins: status=%d body=%s, want 200 %s", role, response.Code, response.Body, want)
	}
}

// signInsRecoveryPath is the API path of the tenant's newest recovery link.
func signInsRecoveryPath(t *testing.T, tenantKey string) string {
	t.Helper()

	var link string
	err := api.db.Pool.QueryRow(t.Context(), `
		select params->>'recovery_url'
		from emails
		where tenant = $1
		order by created_at desc
		limit 1`,
		tenantKey,
	).Scan(&link)
	if err != nil {
		t.Fatal(err)
	}
	parsed, err := url.Parse(link)
	if err != nil {
		t.Fatal(err)
	}
	return strings.TrimPrefix(parsed.Path, "/api/internal") + "?" + parsed.RawQuery
}
