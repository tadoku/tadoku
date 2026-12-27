package e2e_test

import (
	"context"
	"io"
	"log/slog"
	"net/http"
	"net/http/httptest"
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

// oauthGateway is the branch tenant gateway-0123abcd behind the real Oathkeeper with the dev-base config and rules,
// in front of a Tadoku API router for that tenant.
type oauthGateway struct {
	t          *testing.T
	key        tenant.Key
	proxyURL   string
	backendURL string
	cookie     string
	service    *oauth.Service
	client     *http.Client
	// signed holds the Authorization header Oathkeeper sent with the last /v1/ request.
	signed *atomic.Value
	// session holds the Authorization header Oathkeeper sent with the last /authz/ request.
	session *atomic.Value
	// handler is the router behind Oathkeeper, which route replaces.
	handler    atomic.Value
	jwksURL    string
	deployment tenant.Deployment

	scoringEngineEnabled bool
}

func startOAuthGateway(t *testing.T) *oauthGateway {
	t.Helper()
	return startOAuthGatewayWithScoring(t, false)
}

func startOAuthGatewayWithScoring(t *testing.T, scoringEngineEnabled bool) *oauthGateway {
	t.Helper()
	withJWTTime(t, time.Now)
	api.reset(t, "")

	key, _ := tenant.Parse("tadoku/gateway-0123abcd")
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

	g := &oauthGateway{
		t:       t,
		key:     key,
		service: oauth.NewService(oauth.NewRepository(api.db.AppPool), nil),
		client:  &http.Client{Timeout: 3 * time.Second},
		signed:  &atomic.Value{},
		session: &atomic.Value{},

		scoringEngineEnabled: scoringEngineEnabled,
	}
	backend := httptest.NewUnstartedServer(nil)
	t.Cleanup(func() { backend.Close() })
	proxyURL, jwksURL := startEmailGateway(t, "http://"+backend.Listener.Addr().String(), &g.cookie)
	g.jwksURL = jwksURL
	g.deployment, _ = tenant.ParseDeployment(key.String())
	g.route()
	backend.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		switch {
		case strings.HasPrefix(request.URL.Path, "/v1/"):
			g.signed.Store(request.Header.Get("Authorization"))
		case strings.HasPrefix(request.URL.Path, "/authz/"):
			g.session.Store(request.Header.Get("Authorization"))
		}
		g.handler.Load().(http.Handler).ServeHTTP(w, request)
	})
	backend.Start()
	g.proxyURL, g.backendURL = proxyURL, backend.URL
	g.cookie = gatewayAdminCookie(t, key, proxyURL, "tadoku.lab", "", false)
	return g
}

// route puts a new Tadoku API router behind Oathkeeper, built with options.
func (g *oauthGateway) route(options ...routerOption) {
	g.t.Helper()
	options = append(options, func(e *routerEndpoints) { e.jwks = g.jwksURL })
	handler, _, err := newTestRouterWithLeaderboardService(g.t.Context(), api.db.AppPool, api.db.AppPool,
		slog.New(slog.NewTextHandler(io.Discard, nil)), g.scoringEngineEnabled, nil, g.deployment, options...)
	if err != nil {
		g.t.Fatal(err)
	}
	g.handler.Store(http.Handler(handler))
}

// user adds an account named Token Reader, with oauth-apps on for it when flagOn.
func (g *oauthGateway) user(flagOn bool) uuid.UUID {
	g.t.Helper()
	user := uuid.New()
	_, err := api.db.Pool.Exec(g.t.Context(), `with fixture_user as (
			insert into users (tenant, id, display_name)
			values ($1, $2, 'Token Reader')
			returning tenant, id
		)
		insert into accounts (tenant, user_id, email, email_normalized, password_hash)
		select tenant, id, id::text || '@example.test', id::text || '@example.test', 'unused'
		from fixture_user`, g.key.String(), user)
	if err != nil {
		g.t.Fatal(err)
	}
	if flagOn {
		if err := flipt.Grant(g.key, featureflags.OauthApps, user.String()); err != nil {
			g.t.Fatal(err)
		}
	}
	return user
}

func (g *oauthGateway) relate(relation string, user uuid.UUID) {
	g.t.Helper()
	_, err := api.db.Pool.Exec(g.t.Context(), `insert into permission_relationships
		(tenant, object_type, object_id, relation, subject_type, subject_id)
		values ($1, 'app', 'root', $2, 'user', $3)`, g.key.String(), relation, user.String())
	if err != nil {
		g.t.Fatal(err)
	}
}

func (g *oauthGateway) issue(user uuid.UUID, scopes ...string) oauth.IssuedToken {
	g.t.Helper()
	var issued oauth.IssuedToken
	err := postgres.RunInTransaction(tenant.WithKey(g.t.Context(), g.key), api.db.AppPool,
		func(ctx postgres.TxContext) error {
			var err error
			issued, err = g.service.IssueDevelopmentToken(ctx, oauth.DevelopmentToken{UserID: user, Scopes: scopes},
				time.Now())
			return err
		})
	if err != nil {
		g.t.Fatal(err)
	}
	return issued
}

func (g *oauthGateway) revoke(token oauth.IssuedToken) {
	g.t.Helper()
	err := postgres.RunInTransaction(tenant.WithKey(g.t.Context(), g.key), api.db.AppPool,
		func(ctx postgres.TxContext) error {
			_, err := g.service.RevokeDevelopmentToken(ctx, token.ID, time.Now())
			return err
		})
	if err != nil {
		g.t.Fatal(err)
	}
}

// do sends method path through Oathkeeper with the given Authorization and Cookie headers and a JSON body.
func (g *oauthGateway) do(method, path, authorization, cookie, body string) (*http.Response, string) {
	g.t.Helper()
	request, err := http.NewRequestWithContext(g.t.Context(), method, g.proxyURL+path, strings.NewReader(body))
	if err != nil {
		g.t.Fatal(err)
	}
	request.Host = "tadoku.lab"
	request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	if body != "" {
		request.Header.Set("Content-Type", "application/json")
	}
	if authorization != "" {
		request.Header.Set("Authorization", authorization)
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
	return response, string(raw)
}

// check is do for a case that wants status and a body containing wantBody.
func (g *oauthGateway) check(name, method, path, authorization, cookie, body string, want int,
	wantBody string) (*http.Response, string) {
	g.t.Helper()
	response, got := g.do(method, path, authorization, cookie, body)
	g.t.Logf("case=%s status=%d want=%d", name, response.StatusCode, want)
	if response.StatusCode != want || !strings.Contains(got, wantBody) {
		g.t.Errorf("%s: status=%d body=%q, want %d containing %q", name, response.StatusCode, got, want, wantBody)
	}
	return response, got
}

func bearer(token oauth.IssuedToken) string { return "Bearer " + token.Secret }
