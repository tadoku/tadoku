package e2e_test

import (
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"os"
	"strings"
	"testing"
	"time"

	"golang.org/x/crypto/bcrypt"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

const identityBranchA = "tadoku/identity-a-0123abcd"
const identityBranchB = "tadoku/identity-b-0123abcd"
const identityFixturePassword = "Fixture-login-482!"

type identitySessionView struct {
	Account *struct {
		ID              string    `json:"id"`
		Email           string    `json:"email"`
		DisplayName     string    `json:"display_name"`
		CreatedAt       time.Time `json:"created_at"`
		AuthenticatedAt time.Time `json:"authenticated_at"`
	} `json:"account"`
	RecentLogin *bool `json:"recent_login"`
}

func resetIdentity(t *testing.T, seedFiles ...string) {
	t.Helper()
	serialtest.Require(t, "the shared database reset")
	api.reset(t, "")
	if len(seedFiles) == 0 {
		seedFiles = []string{"testdata/IdentityV2/setup.sql"}
	}
	api.resetDatabase(t, t.Context(), seedFiles)
}

func identityRequest(
	t *testing.T,
	handler http.Handler,
	tenantKey, method, path, body, cookie string,
	edit func(*http.Request),
) *httptest.ResponseRecorder {
	t.Helper()
	request := newIdentityRequest(t, tenantKey, method, path, body, cookie, edit)
	response := httptest.NewRecorder()
	atFixtureInstant(t, func() { handler.ServeHTTP(response, request) })
	return response
}

func newIdentityRequest(t *testing.T, tenantKey, method, path, body, cookie string, edit func(*http.Request)) *http.Request {
	t.Helper()
	contents, err := os.ReadFile("testdata/IdentityV2/tokens.json")
	if err != nil {
		t.Fatal(err)
	}
	var tokens map[string]string
	if err := json.Unmarshal(contents, &tokens); err != nil {
		t.Fatal(err)
	}
	request := identityHTTPRequest(method, path, body, cookie)
	request.Header.Set("Authorization", "Bearer "+tokens[tenantKey])
	if edit != nil {
		edit(request)
	}
	return request
}

func identityHTTPRequest(method, path, body, cookie string) *http.Request {
	request := httptest.NewRequest(method, "https://tadoku.lab"+path, strings.NewReader(body))
	request.Header.Set("Content-Type", "application/json")
	request.Header.Set("Origin", "https://tadoku.lab")
	request.Header.Set("Cookie", cookie)
	request.RemoteAddr = "198.51.100.20:12345"
	return request
}

func requireIdentityStatus(t testing.TB, response *httptest.ResponseRecorder, want int) {
	t.Helper()
	if response.Code != want {
		t.Fatalf("status=%d body=%s, want %d", response.Code, response.Body, want)
	}
}

func identityView(t testing.TB, response *httptest.ResponseRecorder) identitySessionView {
	t.Helper()
	requireIdentityStatus(t, response, http.StatusOK)
	var view identitySessionView
	if err := json.Unmarshal(response.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	if response.Header().Get("Cache-Control") != "private, no-store" {
		t.Error("session response may be cached")
	}
	return view
}

func TestIdentityV2RegistrationValidation(t *testing.T) {
	t.Parallel()
	cases := []struct {
		name, email, displayName, password string
		want                               int
	}{
		{"one character name", "anton@tadoku.app", "A", "antonreads99", 400},
		{"33 character name", "anton@tadoku.app", strings.Repeat("A", 33), "antonreads99", 400},
		{"NUL in name", "anton@tadoku.app", "Reader\x00One", "antonreads99", 400},
		{"Hangul fillers", "reader-name@example.test", "\u3164\u3164", "Independent-653!", 400},
		{"zero-width spaces", "reader-name@example.test", "\u200b\u200b", "Independent-653!", 400},
		{"Braille blanks", "reader-name@example.test", "\u2800\u2800", "Independent-653!", 400},
		{"joined emoji", "reader-name@example.test", "👩‍💻", "Independent-653!", 201},
		{"seven character password", "anton@tadoku.app", "Anton", "abc123!", 400},
		{"over 72 bytes", "anton@tadoku.app", "Anton", strings.Repeat("界", 25), 400},
		{"similar domain", "anton@tadoku.app", "Anton", "tadoku.app!", 400},
		{"similar local part", "anton@tadoku.app", "Anton", "anton123", 400},
		{"allowed similarity", "anton@tadoku.app", "Anton", "antonreads99", 201},
		{"case insensitive duplicate", "READER@EXAMPLE.TEST", "Reader", "Independent-653!", 409},
		{"invalid email", "reader", "Reader", "Independent-653!", 400},
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			s := newIdentityScenario(t)

			body, _ := json.Marshal(map[string]string{
				"email":        tc.email,
				"display_name": tc.displayName,
				"password":     tc.password,
			})
			response := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/registration", string(body),
				"", nil)
			requireIdentityStatus(t, response, tc.want)
			if tc.want != 201 && response.Header().Get("Set-Cookie") != "" {
				t.Error("rejected registration created a cookie")
			}
		})
	}
}

func TestIdentityV2RequestSecurity(t *testing.T) {
	t.Parallel()
	for _, tc := range []struct {
		name, path, body, origin, contentType string
		want                                  int
	}{
		{
			"foreign origin", "/identity/login",
			`{"email":"reader@example.test","password":"wrong-password"}`,
			"https://evil.test", "application/json", 403,
		},
		{"missing origin", "/identity/logout", "", "", "application/json", 403},
		{"origin suffix attack", "/identity/logout", "", "https://tadoku.lab.evil.test", "application/json", 403},
		{
			"non JSON", "/identity/login",
			`{"email":"reader@example.test","password":"wrong-password"}`,
			"https://tadoku.lab", "text/plain", 400,
		},
		{
			"foreign return", "/identity/recovery",
			`{"email":"reader@example.test","return_to":"https://evil.test/settings"}`,
			"https://tadoku.lab", "application/json", 400,
		},
		{
			"return credentials", "/identity/recovery",
			`{"email":"reader@example.test","return_to":"https://evil.test@tadoku.app/settings"}`,
			"https://tadoku.lab", "application/json", 400,
		},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := newIdentityScenario(t)

			response := s.identityRequest(t, api.handler, "identity-a", "POST", tc.path, tc.body, "",
				func(r *http.Request) {
					r.Header.Set("Origin", tc.origin)
					r.Header.Set("Content-Type", tc.contentType)
				})
			requireIdentityStatus(t, response, tc.want)
		})
	}
}

func TestIdentityV2LogoutIgnoresBody(t *testing.T) {
	t.Parallel()
	oversized := `{"padding":"` + strings.Repeat("x", 128<<10) + `"}`
	for _, tc := range []struct {
		name, body, origin string
		want               int
	}{
		{"empty", "", "https://tadoku.lab", http.StatusNoContent},
		{"object", "{}", "https://tadoku.lab", http.StatusNoContent},
		{"malformed", "{", "https://tadoku.lab", http.StatusNoContent},
		{"array", "[]", "https://tadoku.lab", http.StatusNoContent},
		{"over the body limit", oversized, "https://tadoku.lab", http.StatusNoContent},
		{"malformed from a foreign origin", "{", "https://evil.test", http.StatusForbidden},
	} {
		t.Run(tc.name, func(t *testing.T) {
			s := newIdentityScenario(t)

			cookie := s.identityLoginCookie(t, "identity-a")
			response := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/logout", tc.body, cookie,
				func(r *http.Request) { r.Header.Set("Origin", tc.origin) })
			requireIdentityStatus(t, response, tc.want)
			if response.Header().Get("Cache-Control") != "private, no-store" {
				t.Error("logout response may be cached")
			}

			response = s.identityRequest(t, api.handler, "identity-a", "GET", "/identity/session", "", cookie, nil)
			if signedIn := identityView(t, response).Account != nil; signedIn != (tc.want != http.StatusNoContent) {
				t.Errorf("signed in=%v after logout answered %d", signedIn, tc.want)
			}
		})
	}
}

func TestIdentityV2LoginTimingAndThrottle(t *testing.T) {
	t.Parallel()
	s := newScenario(t, "identity-a", "identity-b")
	s.seed(t, "identity-a", identityProductionCostSeed)
	s.seed(t, "identity-b", identityProductionCostSeed)

	var passwordHash string
	err := api.db.Pool.QueryRow(t.Context(), `select password_hash
		from accounts
		where tenant = $1
		  and email_normalized = 'reader@example.test'`, s.tenant(t, "identity-a").String(),
	).Scan(&passwordHash)
	if err != nil {
		t.Fatal(err)
	}
	passwordCost, err := bcrypt.Cost([]byte(passwordHash))
	if err != nil || passwordCost != 12 {
		t.Fatalf("timing fixture bcrypt cost=%d, err=%v, want cost 12", passwordCost, err)
	}
	var known, unknown []time.Duration
	for i := 0; i < 8; i++ {
		for _, email := range []string{"reader@example.test", "unknown@example.test"} {
			start := time.Now()
			body := fmt.Sprintf(`{"email":%q,"password":"wrong-password"}`, email)
			response := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login", body, "", nil)
			duration := time.Since(start)
			requireIdentityStatus(t, response, http.StatusUnauthorized)
			if response.Body.String() != "{\"code\":\"wrong_password\",\"message\":\"invalid email or password\"}\n" {
				t.Errorf("credential error differs: %s", response.Body)
			}
			if email == "reader@example.test" {
				known = append(known, duration)
			} else {
				unknown = append(unknown, duration)
			}
		}
	}
	for i := range known {
		t.Logf("bcrypt sample %d known_ns=%d unknown_ns=%d", i, known[i].Nanoseconds(), unknown[i].Nanoseconds())
		if unknown[i] < 50*time.Millisecond {
			t.Errorf("unknown-email request omitted the expensive password comparison: %s", unknown[i])
		}
	}
	for i := 8; i < 10; i++ {
		response := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login",
			`{"email":"reader@example.test","password":"wrong-password"}`, "", nil)
		requireIdentityStatus(t, response, http.StatusUnauthorized)
	}
	response := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login",
		`{"email":"reader@example.test","password":"Fixture-login-482!"}`, "", nil)
	requireIdentityStatus(t, response, http.StatusTooManyRequests)
	if response.Header().Get("Set-Cookie") != "" {
		t.Error("throttled login issued a session")
	}
	response = s.identityRequest(t, api.handler, "identity-b", "POST", "/identity/login",
		`{"email":"reader@example.test","password":"Fixture-login-482!"}`, "", nil)
	requireIdentityStatus(t, response, http.StatusOK)
}

func requireRecentLogin(t testing.TB, response *httptest.ResponseRecorder, want bool) {
	t.Helper()
	var view identitySessionView
	if err := json.Unmarshal(response.Body.Bytes(), &view); err != nil {
		t.Fatal(err)
	}
	if view.RecentLogin == nil || *view.RecentLogin != want {
		t.Errorf("body=%s, want recent_login %v", response.Body, want)
	}
}

func TestIdentitySessionRecentLogin(t *testing.T) {
	t.Parallel()
	s := newIdentityScenario(t)

	response := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/registration",
		`{"email":"new@example.test","display_name":"New Reader","password":"Independent-653!"}`, "", nil)
	requireIdentityStatus(t, response, http.StatusCreated)
	requireRecentLogin(t, response, true)

	response = s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login",
		`{"email":"reader@example.test","password":"Fixture-login-482!"}`, "", nil)
	requireIdentityStatus(t, response, http.StatusOK)
	requireRecentLogin(t, response, true)
	cookie := response.Result().Cookies()[0].String()

	for _, tc := range []struct {
		description, age string
		want             bool
	}{
		{"fresh login", "0 seconds", true},
		{"login exactly one hour ago", "1 hour", true},
		{"login over one hour ago", "1 hour 1 second", false},
		{"login in the future", "-1 second", false},
	} {
		t.Run(tc.description, func(t *testing.T) {
			_, err := api.db.Pool.Exec(t.Context(), `update sessions
				set authenticated_at = $2::timestamptz - $3::interval
				where tenant = $1`, s.tenant(t, "identity-a").String(), fixtureInstant, tc.age)
			if err != nil {
				t.Fatal(err)
			}

			response := s.identityRequest(t, api.handler, "identity-a", "GET", "/identity/session", "", cookie, nil)
			if identityView(t, response).Account == nil {
				t.Fatal("session no longer authenticates")
			}
			requireRecentLogin(t, response, tc.want)
		})
	}

	response = s.identityRequest(t, api.handler, "identity-a", "GET", "/identity/session", "", "", nil)
	if identityView(t, response).Account != nil {
		t.Fatal("guest session has an account")
	}
	requireRecentLogin(t, response, false)
}

func TestIdentityV2SessionJourney(t *testing.T) {
	t.Parallel()
	s := newIdentityScenario(t)

	response := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/registration",
		`{"email":"new@example.test","display_name":"New Reader","password":"Independent-653!"}`, "", nil)
	requireIdentityStatus(t, response, http.StatusCreated)
	cookies := response.Result().Cookies()
	if len(cookies) != 1 {
		t.Fatal("registration must set one session cookie")
	}
	first := cookies[0]
	secret, err := base64.RawURLEncoding.DecodeString(first.Value)
	if err != nil || len(secret) != 32 {
		t.Fatal("session token does not contain a 256-bit secret")
	}
	digest := sha256.Sum256([]byte(first.Value))
	var storedHash, passwordHash string
	err = api.db.Pool.QueryRow(t.Context(), `select s.token_hash, a.password_hash
		from sessions s
		join accounts a on a.tenant = s.tenant
		  and a.user_id = s.user_id
		where s.tenant = $1
		  and a.email_normalized = 'new@example.test'`, s.tenant(t, "identity-a").String(),
	).Scan(&storedHash, &passwordHash)
	if err != nil {
		t.Fatal(err)
	}
	if storedHash != hex.EncodeToString(digest[:]) || !strings.HasPrefix(passwordHash, "$2a$12$") {
		t.Error("credentials were not stored as SHA-256/bcrypt cost 12 hashes")
	}
	if first.Name != identitySessionCookieName(s.tenant(t, "identity-a")) || first.Domain != "tadoku.lab" ||
		!first.HttpOnly || !first.Secure || first.SameSite != http.SameSiteLaxMode ||
		first.Path != "/" || first.MaxAge != 7*24*60*60 {
		t.Error("registration cookie violates tenant security policy")
	}
	response = s.identityRequest(t, api.handler, "identity-a", "GET", "/identity/session", "", first.String(), nil)
	view := identityView(t, response)
	if view.Account == nil || view.Account.Email != "new@example.test" ||
		view.Account.DisplayName != "New Reader" || !view.Account.CreatedAt.Equal(fixtureInstant) ||
		!view.Account.AuthenticatedAt.Equal(fixtureInstant) {
		t.Fatal("registration did not persist the complete session account")
	}
	response = s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/login",
		`{"email":"NEW@EXAMPLE.TEST","password":"Independent-653!"}`, "", nil)
	requireIdentityStatus(t, response, http.StatusOK)
	second := response.Result().Cookies()[0]
	if first.Value == second.Value {
		t.Error("login reused a session token")
	}
	response = s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/logout", "", second.String(), nil)
	requireIdentityStatus(t, response, http.StatusNoContent)
	cleared := response.Result().Cookies()[0]
	if cleared.Name != second.Name || cleared.MaxAge != -1 || cleared.Domain != second.Domain {
		t.Error("logout failed to clear the selected tenant cookie")
	}
	response = s.identityRequest(t, api.handler, "identity-a", "GET", "/identity/session", "", second.String(), nil)
	if identityView(t, response).Account != nil {
		t.Error("revoked session still authenticates")
	}
	response = s.identityRequest(t, api.handler, "identity-a", "GET", "/identity/session", "", first.String(), nil)
	if identityView(t, response).Account == nil {
		t.Error("logout revoked another valid login")
	}
}
