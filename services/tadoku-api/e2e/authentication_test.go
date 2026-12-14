package e2e_test

import (
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v4"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

func TestAuthentication(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{
			description: []string{"missing", "tenant"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"malformed", "tenant"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"bare", "tenant"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"user"},
			want:        http.StatusOK,
		},
		{
			description: []string{"legacy", "type"},
			want:        http.StatusOK,
		},
		{
			description: []string{"guest"},
			want:        http.StatusOK,
		},
		{
			description: []string{"without", "exp"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"old", "iat"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"wrong", "issuer"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"lowercase", "bearer"},
			want:        http.StatusOK,
		},
		{
			description: []string{"repeated", "authorization"},
			want:        http.StatusOK,
		},
		{
			description: []string{"malformed", "then", "valid", "header"},
			want:        http.StatusOK,
		},
		{
			description: []string{"without", "credentials"},
			want:        http.StatusBadRequest,
		},
		{
			description: []string{"wrong", "scheme"},
			want:        http.StatusBadRequest,
		},
		{
			description: []string{"empty", "bearer"},
			want:        http.StatusBadRequest,
		},
		{
			description: []string{"malformed", "token"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"bad", "signature"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"unknown", "kid"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"missing", "kid"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"wrong", "algorithm"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"unsigned", "token"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"expired"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"expiration", "boundary"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"future", "nbf"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"future", "iat"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"invalid", "token", "after", "malformed", "header"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"missing", "iat"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"service", "token"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"non", "uuid", "subject"},
			want:        http.StatusUnauthorized,
		},
		{
			description: []string{"nil", "uuid", "subject"},
			want:        http.StatusUnauthorized,
		},
	}

	for _, test := range tests {
		name := APITestName("Authentication", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}

// TestAuthenticationRejectsAnEmptyTenantClaim covers the token production Oathkeeper signs for a malformed branch
// route: a validly signed token whose tenant claim is empty is refused, while the same token naming the tenant passes.
func TestAuthenticationRejectsAnEmptyTenantClaim(t *testing.T) {
	t.Parallel()
	s := newScenario(t, "primary")
	for claim, want := range map[string]int{
		s.tenant(t, "primary").Key().String(): http.StatusOK,
		"":                                    http.StatusUnauthorized,
	} {
		claims, err := castClaimsFor(claim, user)
		if err != nil {
			t.Fatal(err)
		}
		token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
		token.Header["kid"] = scenarioSigner.kid
		signed, err := token.SignedString(scenarioSigner.key)
		if err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest(http.MethodGet, "/test/authentication", nil)
		request.Header.Set("Authorization", "Bearer "+signed)
		if got := s.serveRequest(api.handler, request).Code; got != want {
			t.Errorf("tenant claim %q: status %d, want %d", claim, got, want)
		}
	}
}

// TestAuthenticationClientJWTIsOnlyAGuest covers the token Oathkeeper signs for the OAuth protocol endpoints, where the
// app authenticates itself: type client without a subject is a guest on every route, and with a subject it is refused.
func TestAuthenticationClientJWTIsOnlyAGuest(t *testing.T) {
	t.Parallel()
	s := newScenario(t, "primary")
	claims, err := castClaimsFor(s.tenant(t, "primary").Key().String(), user)
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name, subject, path, wantSubject string
		want                             int
	}{
		{name: "client JWT", path: "/test/authentication", wantSubject: "guest", want: http.StatusOK},
		{name: "client JWT on a signed-in route", path: "/emails", want: http.StatusUnauthorized},
		{name: "client JWT naming a user", subject: claims.Subject, path: "/test/authentication",
			want: http.StatusUnauthorized},
	} {
		client := claims
		client.Type, client.Subject, client.Session = "client", test.subject, nil
		token := jwt.NewWithClaims(jwt.SigningMethodRS256, client)
		token.Header["kid"] = scenarioSigner.kid
		signed, err := token.SignedString(scenarioSigner.key)
		if err != nil {
			t.Fatal(err)
		}
		request := httptest.NewRequest(http.MethodGet, test.path, nil)
		request.Header.Set("Authorization", "Bearer "+signed)
		response := s.serveRequest(api.handler, request)
		if response.Code != test.want || response.Header().Get("X-Test-Identity-Subject") != test.wantSubject {
			t.Errorf("%s: status %d subject %q, want %d %q", test.name, response.Code,
				response.Header().Get("X-Test-Identity-Subject"), test.want, test.wantSubject)
		}
	}
}

func observeIdentity(w http.ResponseWriter, r *http.Request) {
	if key, ok := tenant.FromContext(r.Context()); ok {
		w.Header().Set("X-Test-Tenant", key.String())
	}
	if user := identity.FromContext(r.Context()); user != nil {
		subject := "guest"
		if userID, ok := user.Actor.AccountID(); ok {
			subject = userID.String()
		}
		writeIdentityHeaders(w.Header(), subject, user.DisplayName, user.Email, user.IssuedAt)
	}
	writeAuthenticationSuccess(w)
}

func writeAuthenticationSuccess(w http.ResponseWriter) {
	w.Header().Set("Content-Type", "application/json; charset=UTF-8")
	_, _ = w.Write([]byte("{\"status\":\"success\"}\n"))
}

func writeIdentityHeaders(header http.Header, subject, displayName, email string, issuedAt time.Time) {
	header.Set("X-Test-Identity-Subject", subject)
	header.Set("X-Test-Identity-Display-Name", displayName)
	header.Set("X-Test-Identity-Email", email)
	header.Set("X-Test-Identity-Created-At", issuedAt.UTC().Format(time.RFC3339))
}

func TestAuthenticationDoesNotChangeProbesOrUnknownRoutes(t *testing.T) {
	for _, test := range []struct {
		method string
		path   string
		want   int
	}{
		{method: http.MethodGet, path: "/livez", want: http.StatusOK},
		{method: http.MethodGet, path: "/readyz", want: http.StatusOK},
		{method: http.MethodGet, path: "/authz/ping", want: http.StatusNotFound},
		{method: http.MethodGet, path: "/immersion/ping", want: http.StatusNotFound},
		{method: http.MethodGet, path: "/immersion/unknown", want: http.StatusNotFound},
	} {
		t.Run(test.method+" "+test.path, func(t *testing.T) {
			for _, authorization := range []string{"", "Bearer invalid-token"} {
				request := httptest.NewRequest(test.method, test.path, nil)
				if authorization != "" {
					request.Header.Set("Authorization", authorization)
				}
				response := httptest.NewRecorder()
				api.handler.ServeHTTP(response, request)
				if response.Code != test.want {
					t.Errorf("authorization=%q status=%d, want %d", authorization, response.Code, test.want)
				}
			}
		})
	}
}

func TestAuthenticationBranch(t *testing.T) {
	t.Parallel()

	s := &fixtureScenario{scenario: newScenario(t, primaryRole, "other")}
	deployment, err := tenant.ParseDeployment(s.tenant(t, primaryRole).String())
	if err != nil {
		t.Fatal(err)
	}
	handler, _, err := newTestRouterWithLeaderboardService(
		t.Context(),
		api.db.AppPool,
		api.db.AppPool,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		false,
		api.leaderboard,
		deployment,
	)
	if err != nil {
		t.Fatal(err)
	}

	for _, test := range []struct {
		description []string
		role        string
		as          member
		want        int
	}{
		{description: []string{"own", "tenant"}, role: primaryRole, as: admin, want: http.StatusOK},
		{description: []string{"other", "tenant"}, role: "other", as: guest, want: http.StatusMisdirectedRequest},
	} {
		name := APITestName("AuthenticationBranch", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			directory := filepath.Join("testdata", name)
			request := readHTTPRequest(t, directory)
			defer request.Body.Close()

			recorder := s.serveWith(t, handler, test.role, test.as, request)
			checkRecordedHTTPGolden(t, request, recorder, directory, test.want, *updateGoldens, s.normalize)
		})
	}
}
