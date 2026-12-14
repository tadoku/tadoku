package e2e_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
	"slices"
	"strconv"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

// oauthAppsFor turns oauth-apps on for the listed user IDs only.
type oauthAppsFor []string

func (users oauthAppsFor) EvaluateBoolean(
	_ context.Context,
	request featureflags.EvaluationRequest,
) (featureflags.ProviderResult, error) {
	enabled := request.FlagKey == featureflags.OauthApps.Key() && slices.Contains(users, request.EntityID)
	return featureflags.ProviderResult{Enabled: enabled, Reason: "MATCH_EVALUATION_REASON"}, nil
}

// TestOAuthGatewayRefusals runs development access tokens through Oathkeeper's dev-base bearer rule into /api/v1.
// Oathkeeper never routes a token to /api/internal, so the test also replays the JWT it signed for one directly to an
// internal route, which the API must refuse. Oathkeeper logs the URL of a refused request, so the token-in-query case
// escapes the token's first underscore: it still decodes to the live token, and the gateway's log check keeps proving
// that no Authorization header is logged.
func TestOAuthGatewayRefusals(t *testing.T) {
	withJWTTime(t, time.Now)
	api.reset(t, "")

	key, _ := tenant.Parse("tadoku/gateway-0123abcd")
	ctx := tenant.WithKey(t.Context(), key)
	_, err := api.db.Pool.Exec(t.Context(), "insert into tenants(key, kind) values($1, 'test')", key.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		cleanup, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := api.db.Pool.Exec(cleanup, "delete from tenants where key=$1", key.String()); err != nil {
			t.Error(err)
		}
	})

	reader, banned, flagOff := uuid.New(), uuid.New(), uuid.New()
	for _, user := range []uuid.UUID{reader, banned, flagOff} {
		_, err := api.db.Pool.Exec(t.Context(), `with fixture_user as (
				insert into users (tenant, id, display_name)
				values ($1, $2, 'Token Reader')
				returning tenant, id
			)
			insert into accounts (tenant, user_id, email, email_normalized, password_hash)
			select tenant, id, id::text || '@example.test', id::text || '@example.test', 'unused'
			from fixture_user`, key.String(), user)
		if err != nil {
			t.Fatal(err)
		}
	}
	_, err = api.db.Pool.Exec(t.Context(), `insert into permission_relationships
		(tenant, object_type, object_id, relation, subject_type, subject_id)
		values ($1, 'app', 'root', 'banned', 'user', $2)`, key.String(), banned.String())
	if err != nil {
		t.Fatal(err)
	}

	service := oauth.NewService(oauth.NewRepository(api.db.AppPool), nil)
	issue := func(user uuid.UUID, scopes ...string) oauth.IssuedToken {
		t.Helper()
		var issued oauth.IssuedToken
		err := postgres.RunInTransaction(ctx, api.db.AppPool, func(ctx postgres.TxContext) error {
			var err error
			issued, err = service.IssueDevelopmentToken(ctx, oauth.DevelopmentToken{UserID: user, Scopes: scopes},
				time.Now())
			return err
		})
		if err != nil {
			t.Fatal(err)
		}
		return issued
	}

	profileToken := issue(reader, "profile:read")
	logsToken := issue(reader, "logs:read")
	revokedToken := issue(reader, "profile:read")
	limitedToken := issue(reader, "profile:read")
	appLimitedToken := issue(reader, "profile:read")
	bannedToken := issue(banned, "profile:read")
	flagOffToken := issue(flagOff, "profile:read")
	err = postgres.RunInTransaction(ctx, api.db.AppPool, func(ctx postgres.TxContext) error {
		_, err := service.RevokeDevelopmentToken(ctx, revokedToken.ID, time.Now())
		return err
	})
	if err != nil {
		t.Fatal(err)
	}

	var cookie string
	backend := httptest.NewUnstartedServer(nil)
	t.Cleanup(func() { backend.Close() })
	proxyURL, jwksURL := startEmailGateway(t, "http://"+backend.Listener.Addr().String(), &cookie)
	deployment, _ := tenant.ParseDeployment(key.String())
	handler, _, err := newTestRouterWithLeaderboardService(t.Context(), api.db.AppPool, api.db.AppPool,
		slog.New(slog.NewTextHandler(io.Discard, nil)), false, nil, deployment,
		func(e *routerEndpoints) { e.jwks = jwksURL },
		withFeatureFlags(oauthAppsFor{reader.String(), banned.String()}),
	)
	if err != nil {
		t.Fatal(err)
	}
	var signed atomic.Value
	backend.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		if strings.HasPrefix(request.URL.Path, "/v1/") {
			signed.Store(request.Header.Get("Authorization"))
		}
		handler.ServeHTTP(w, request)
	})
	backend.Start()
	cookie = gatewayAdminCookie(t, key, proxyURL, "tadoku.dev.lab", "", false)

	client := &http.Client{Timeout: 3 * time.Second}
	call := func(path, authorization, cookie string) (*http.Response, string) {
		t.Helper()
		request, err := http.NewRequestWithContext(t.Context(), "GET", proxyURL+path, nil)
		if err != nil {
			t.Fatal(err)
		}
		request.Host = "tadoku.dev.lab"
		request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
		if authorization != "" {
			request.Header.Set("Authorization", authorization)
		}
		if cookie != "" {
			request.Header.Set("Cookie", cookie)
		}
		response, err := client.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()
		body, err := io.ReadAll(response.Body)
		if err != nil {
			t.Fatal(err)
		}
		return response, string(body)
	}
	check := func(name, path, authorization, cookie string, want int, wantBody string) *http.Response {
		t.Helper()
		response, body := call(path, authorization, cookie)
		t.Logf("case=%s status=%d want=%d", name, response.StatusCode, want)
		if response.StatusCode != want || !strings.Contains(body, wantBody) {
			t.Errorf("%s: status=%d body=%q, want %d containing %q", name, response.StatusCode, body, want, wantBody)
		}
		return response
	}
	bearer := func(token oauth.IssuedToken) string { return "Bearer " + token.Secret }

	check("token with its scope", "/api/v1/me", bearer(profileToken), "", 200,
		`{"display_name":"Token Reader","id":"`+reader.String()+`"}`)
	scope := check("token without the scope", "/api/v1/me", bearer(logsToken), "", 403, `"insufficient_scope"`)
	if got := scope.Header.Get("WWW-Authenticate"); got != `Bearer error="insufficient_scope"` {
		t.Errorf("insufficient scope WWW-Authenticate=%q", got)
	}
	unknown := check("unknown token", "/api/v1/me", "Bearer tdk_oat_unknown", "", 401, "")
	if got := unknown.Header.Get("WWW-Authenticate"); got != "Bearer" {
		t.Errorf("unknown token WWW-Authenticate=%q, want Bearer", got)
	}
	check("revoked token", "/api/v1/me", bearer(revokedToken), "", 401, "")
	check("token in the query", "/api/v1/me?access_token="+strings.Replace(profileToken.Secret, "_", "%5F", 1),
		"", "", 401, "")
	check("cookie on v1", "/api/v1/me", "", cookie, 401, "")
	check("cookie beside a foreign bearer on v1", "/api/v1/me", "Bearer tdk_at_other", cookie, 401, "")
	call("/api/v1/me", bearer(profileToken), "")
	replay, err := http.NewRequestWithContext(t.Context(), "GET", backend.URL+"/authz/current-user/role", nil)
	if err != nil {
		t.Fatal(err)
	}
	replay.Header.Set("Authorization", signed.Load().(string))
	replayed, err := client.Do(replay)
	if err != nil {
		t.Fatal(err)
	}
	replayed.Body.Close()
	if replayed.StatusCode != http.StatusUnauthorized {
		t.Errorf("token JWT on an internal route: status=%d, want 401", replayed.StatusCode)
	}
	check("token on internal", "/api/internal/authz/current-user/role", bearer(profileToken), "", 401, "")
	check("token with an unrelated cookie stays guest on internal", "/api/internal/authz/current-user/role",
		bearer(profileToken), "analytics=unrelated", 200, `{"role":"guest"}`)
	check("banned user's token", "/api/v1/me", bearer(bannedToken), "", 403, "")
	check("flag off for the token's user", "/api/v1/me", bearer(flagOffToken), "", 404, `"not_found"`)

	for range 60 {
		check("token within its limit", "/api/v1/me", bearer(limitedToken), "", 200, "")
	}
	limited := check("token over 60 a minute", "/api/v1/me", bearer(limitedToken), "", 429, `"rate_limited"`)
	if seconds, err := strconv.Atoi(limited.Header.Get("Retry-After")); err != nil || seconds < 1 || seconds > 60 {
		t.Errorf("token limit Retry-After=%q, want 1 to 60 seconds", limited.Header.Get("Retry-After"))
	}

	appKey := "tenant:" + key.String() + ":oauth:app:" + appLimitedToken.AppID.String()
	err = leaderboardValkey.client.Do(t.Context(),
		leaderboardValkey.client.B().Set().Key(appKey).Value("600").Px(time.Minute).Build()).Error()
	if err != nil {
		t.Fatal(err)
	}
	check("app over 600 a minute", "/api/v1/me", bearer(appLimitedToken), "", 429, `"rate_limited"`)
}

func TestOAuthTokenCallbackGolden(t *testing.T) {
	for _, test := range []struct {
		description []string
		want        int
	}{
		{description: []string{"missing", "credential"}, want: http.StatusUnauthorized},
		{description: []string{"unknown", "token"}, want: http.StatusOK},
	} {
		name := APITestName("OauthProxyTokenCheck", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runCase(t, api, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
