package e2e_test

import (
	"bytes"
	"context"
	"crypto/rand"
	"crypto/rsa"
	"crypto/sha256"
	"encoding/base64"
	"encoding/hex"
	"encoding/json"
	"errors"
	"fmt"
	"io"
	"log/slog"
	"math/big"
	"net"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"os/exec"
	"path/filepath"
	"reflect"
	"strings"
	"sync/atomic"
	"testing"
	"time"

	"github.com/bazelbuild/rules_go/go/runfiles"
	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"go.yaml.in/yaml/v3"
	"golang.org/x/crypto/bcrypt"
)

func TestEmailGatewayCookieAndBearer(t *testing.T) {
	withJWTTime(t, time.Now)
	api.reset(t, "")

	key, _ := tenant.Parse("tadoku/gateway-0123abcd")
	_, err := api.db.Pool.Exec(t.Context(), "insert into tenants(key, kind) values($1, 'test')", key.String())
	if err != nil {
		t.Fatal(err)
	}

	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), 5*time.Second)
		defer cancel()
		if _, err := api.db.Pool.Exec(ctx, "delete from tenants where key=$1", key.String()); err != nil {
			t.Error(err)
		}
	})

	id := writeEmail(t, tenant.WithKey(t.Context(), key), emailService(), recoveryMail())

	secret := make([]byte, 32)
	if _, err := rand.Read(secret); err != nil {
		t.Fatal(err)
	}

	raw := "tdk_at_tadoku_gateway-0123abcd_" + base64.RawURLEncoding.EncodeToString(secret)
	hash := sha256.Sum256([]byte(raw))
	if _, err := api.db.Pool.Exec(t.Context(), `insert into access_tokens(tenant, name, token_hash, scopes, expires_at)
		values($1, 'proxy', $2, array['email:read'], now()+interval '1 hour')`,
		key.String(), hex.EncodeToString(hash[:])); err != nil {
		t.Fatal(err)
	}

	var cookie string
	backend := httptest.NewUnstartedServer(nil)
	t.Cleanup(func() { backend.Close() })

	proxyURL, jwksURL := startEmailGateway(t, "http://"+backend.Listener.Addr().String(), &cookie)
	deployment, _ := tenant.ParseDeployment(key.String())

	handler, _, err := newTestRouterWithLeaderboardService(t.Context(), api.db.AppPool, api.db.AppPool,
		slog.New(slog.NewTextHandler(io.Discard, nil)), false, nil, deployment,
		func(e *routerEndpoints) { e.jwks = jwksURL })
	if err != nil {
		t.Fatal(err)
	}

	var active atomic.Value
	active.Store(http.HandlerFunc(handler.ServeHTTP))
	backend.Config.Handler = http.HandlerFunc(func(w http.ResponseWriter, request *http.Request) {
		active.Load().(http.HandlerFunc).ServeHTTP(w, request)
	})
	backend.Start()

	hosts := []string{"tadoku.lab"}
	forwardedProto := ""
	if os.Getenv("TADOKU_TEST_EMAIL_GATEWAY_RENDER") != "" {
		hosts = []string{"tadoku.app", "r2-0123abcd.preview.tadoku.app"}
		forwardedProto = "https"
	}
	host := hosts[0]
	branch := "gateway-0123abcd"
	client := &http.Client{Timeout: 3 * time.Second}
	cookie = gatewayAdminCookie(t, key, proxyURL, host, forwardedProto, true)
	readerCookie := gatewayAdminCookie(t, key, proxyURL, host, forwardedProto, false)

	check := func(name, path, authorization, cookie string, want int) {
		t.Helper()
		req, err := http.NewRequestWithContext(t.Context(), "GET", proxyURL+"/api/internal"+path, nil)
		if err != nil {
			t.Fatal(err)
		}

		req.Host = host
		req.Header.Set("X-Forwarded-Proto", forwardedProto)
		req.Header.Set("X-Dev-Branch", branch)
		req.Header.Set("Authorization", authorization)
		req.Header.Set("Cookie", cookie)

		response, err := client.Do(req)
		if err != nil {
			t.Fatal(err)
		}
		defer response.Body.Close()

		body, err := io.ReadAll(response.Body)
		if err != nil {
			t.Fatal(err)
		}

		t.Logf("host=%s proto=%s case=%s status=%d want=%d", host, forwardedProto, name, response.StatusCode, want)
		if response.StatusCode != want {
			t.Errorf("%s %s: status=%d want=%d body=%s", host, name, response.StatusCode, want, body)
		}
		if path == "/authz/current-user/role" && want == 200 && string(body) != "{\"role\":\"guest\"}\n" {
			t.Errorf("token on guest-readable route did not stay guest: %s", body)
		}
		if want == 200 && path == "/identity/session" && !bytes.Contains(body, []byte(`"account"`)) {
			t.Errorf("%s did not return the actual identity session", name)
		}
		if want == 200 && strings.HasPrefix(path, "/emails") && !bytes.Contains(body, []byte(id.String())) {
			t.Errorf("%s did not return owned email", name)
		}
	}

	for _, host = range hosts {
		check("public identity guest", "/identity/session", "", "", 200)
		check("public identity unrelated", "/identity/session", "", "analytics=unrelated", 200)
		check("public identity valid cookie", "/identity/session", "", cookie, 200)
		check("bearer list", "/emails", "Bearer "+raw, "", 200)
		check("bearer unrelated cookie", "/emails", "Bearer "+raw, "analytics=unrelated", 200)
		check("bearer expired Kratos", "/emails", "Bearer "+raw, "ory_kratos_session=expired", 200)
		check("bearer native session cookie", "/emails", "Bearer "+raw, cookie, 200)
		check("bearer mixed cookies", "/emails", "Bearer "+raw, "analytics=unrelated; tadoku_session=invalid; "+
			"tadoku_session_tadoku_gateway-0123abcd=invalid; "+cookie, 200)
		check("invalid token admin cookie", "/emails", "Bearer tdk_at_invalid", cookie, 401)
		check("unrelated guest", "/emails", "", "analytics=unrelated", 401)
		check("expired Kratos guest", "/emails", "", "ory_kratos_session=expired", 401)
		check("bearer outside email stays guest", "/authz/current-user/role", "Bearer "+raw, "analytics=unrelated", 200)
		check("bearer protected route with cookie denied", "/profile/users", "Bearer "+raw, "analytics=unrelated", 401)
		check("bearer detail", "/emails/"+id.String(), "Bearer "+raw, "", 200)
		check("bearer reader cookie precedence", "/emails", "Bearer "+raw, readerCookie, 200)
		check("reader cookie denied", "/emails", "", readerCookie, 403)
		check("forged bearer admin cookie replaced", "/emails", "Bearer invalid", cookie, 200)
		check("cookie admin", "/emails", "", cookie, 200)
		check("forged session", "/emails", "", "tadoku_session_tadoku_gateway-0123abcd=invalid", 401)
		check("anonymous", "/emails", "", "", 401)
		check("forged jwt", "/emails", "Bearer invalid", "", 401)
		check("token outside email", "/authz/current-user/role", "Bearer "+raw, "", 401)
		check("cookie detail", "/emails/"+id.String(), "", cookie, 200)
	}
	_, err = api.db.Pool.Exec(t.Context(), `update sessions
		set expires_at = now() - interval '1 hour'
		where tenant = $1`, key.String())
	if err != nil {
		t.Fatal(err)
	}
	check("expired session", "/emails", "", cookie, 401)
	check("bearer expired native session", "/emails", "Bearer "+raw, cookie, 200)
	_, err = api.db.Pool.Exec(t.Context(), `update sessions
		set expires_at = now() + interval '1 hour'
		where tenant = $1`, key.String())
	if err != nil {
		t.Fatal(err)
	}

	logout, err := http.NewRequestWithContext(t.Context(), "POST", proxyURL+"/api/internal/identity/logout", nil)
	if err != nil {
		t.Fatal(err)
	}
	logout.Host = host
	logout.Header.Set("X-Forwarded-Proto", forwardedProto)
	logout.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	logout.Header.Set("Origin", "https://tadoku.lab")
	logout.Header.Set("Content-Type", "application/json")
	logout.Header.Set("Cookie", cookie)
	loggedOut, err := client.Do(logout)
	if err != nil {
		t.Fatal(err)
	}
	loggedOut.Body.Close()
	if loggedOut.StatusCode != http.StatusNoContent {
		t.Fatalf("logout status=%d", loggedOut.StatusCode)
	}

	check("revoked session", "/emails", "", cookie, 401)
	check("bearer revoked native session", "/emails", "Bearer "+raw, cookie, 200)
	other, _ := tenant.ParseDeployment("tadoku/other-0123abcd")
	otherHandler, _, err := newTestRouterWithLeaderboardService(t.Context(), api.db.AppPool, api.db.AppPool,
		slog.New(slog.NewTextHandler(io.Discard, nil)), false, nil, other,
		func(e *routerEndpoints) { e.jwks = jwksURL })
	if err != nil {
		t.Fatal(err)
	}
	active.Store(http.HandlerFunc(otherHandler.ServeHTTP))
	branch = "other-0123abcd"
	check("token wrong deployment", "/emails", "Bearer "+raw, "analytics=unrelated", 421)
	active.Store(http.HandlerFunc(handler.ServeHTTP))
	branch = "gateway-0123abcd"
	_, err = api.db.Pool.Exec(t.Context(),
		"update access_tokens set revoked_at=now() where token_hash=$1", hex.EncodeToString(hash[:]),
	)
	if err != nil {
		t.Fatal(err)
	}
	check("revoked token", "/emails", "Bearer "+raw, "", 401)
	if os.Getenv("TADOKU_TEST_EMAIL_GATEWAY_RENDER") != "" {
		host = hosts[0]
		forwardedProto = ""
		check("plain HTTP refused", "/emails", "Bearer "+raw, "", 404)
	}
}

func gatewayAdminCookie(t *testing.T, key tenant.Key, proxyURL, host, forwardedProto string, admin bool) string {
	t.Helper()
	userID := uuid.New()
	email := userID.String() + "@example.test"
	hash, err := bcrypt.GenerateFromPassword([]byte(identityFixturePassword), bcrypt.MinCost)
	if err != nil {
		t.Fatal(err)
	}
	_, err = api.db.Pool.Exec(t.Context(), `with fixture_user as (
			insert into users (tenant, id, display_name)
			values ($1, $2, 'Gateway Admin')
			returning tenant, id
		)
		insert into accounts (tenant, user_id, email, email_normalized, password_hash)
		select tenant, id, $4, $4, $3
		from fixture_user`, key.String(), userID, string(hash), email)
	if err != nil {
		t.Fatal(err)
	}

	body := fmt.Sprintf(`{"email":%q,"password":%q}`, email, identityFixturePassword)
	request, err := http.NewRequestWithContext(
		t.Context(), "POST", proxyURL+"/api/internal/identity/login", strings.NewReader(body),
	)
	if err != nil {
		t.Fatal(err)
	}
	request.Host = host
	request.Header.Set("X-Forwarded-Proto", forwardedProto)
	request.Header.Set("X-Dev-Branch", strings.TrimPrefix(key.String(), "tadoku/"))
	request.Header.Set("Origin", "https://tadoku.lab")
	request.Header.Set("Content-Type", "application/json")

	client := &http.Client{Timeout: 3 * time.Second}
	started := time.Now()
	response, err := client.Do(request)
	if err != nil {
		t.Fatal(err)
	}
	defer response.Body.Close()
	t.Logf("gateway login completed in %s (client limit %s)", time.Since(started), client.Timeout)

	var view identitySessionView
	if err := json.NewDecoder(response.Body).Decode(&view); err != nil {
		t.Fatal(err)
	}
	if response.StatusCode != http.StatusOK || view.Account == nil ||
		view.Account.ID != userID.String() || view.Account.DisplayName != "Gateway Admin" ||
		view.Account.Email != email {
		t.Fatalf(
			"gateway login: status=%d account=%+v",
			response.StatusCode, view.Account,
		)
	}

	if admin {
		_, err = api.db.Pool.Exec(t.Context(), `insert into permission_relationships
			(tenant, object_type, object_id, relation, subject_type, subject_id)
			values ($1, 'app', 'root', 'admins', 'user', $2)`,
			key.String(),
			view.Account.ID,
		)
		if err != nil {
			t.Fatal(err)
		}
	}

	cookies := response.Cookies()
	if len(cookies) != 1 || cookies[0].Name != "tadoku_session_tadoku_gateway-0123abcd" {
		t.Fatal("gateway login did not issue the tenant's v2 cookie")
	}
	return cookies[0].Name + "=" + cookies[0].Value
}

func startEmailGateway(t *testing.T, backend string, cookie *string) (string, string) {
	t.Helper()

	dir := t.TempDir()
	configDir := filepath.Join(dir, "config")
	if err := os.Mkdir(configDir, 0700); err != nil {
		t.Fatal(err)
	}

	resolve := func(path string) string {
		t.Helper()
		result, err := runfiles.Rlocation(path)
		if err != nil {
			t.Fatal(err)
		}
		return result
	}

	load := func(path string) []byte {
		t.Helper()
		raw, err := os.ReadFile(resolve(path))
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}

	configRaw := load("tadoku/k8s/dev/base/oathkeeper/oathkeeper.yaml")
	rulesRaw := load("tadoku/k8s/dev/base/oathkeeper/rules.yaml")
	binary := "oathkeeper_v26_2_0/oathkeeper"
	if rendered := os.Getenv("TADOKU_TEST_EMAIL_GATEWAY_RENDER"); rendered != "" {
		configRaw, rulesRaw = renderedEmailGateway(t, rendered)
		binary = "oathkeeper_v25_4_0/oathkeeper"
	}

	var config map[string]any
	if err := yaml.Unmarshal(configRaw, &config); err != nil {
		t.Fatal(err)
	}

	port := func() int {
		t.Helper()
		l, err := net.Listen("tcp", "127.0.0.1:0")
		if err != nil {
			t.Fatal(err)
		}
		p := l.Addr().(*net.TCPAddr).Port
		l.Close()
		return p
	}

	proxyPort, apiPort := port(), port()
	serve := config["serve"].(map[string]any)
	serve["proxy"].(map[string]any)["port"] = proxyPort
	serve["proxy"].(map[string]any)["host"] = "127.0.0.1"
	serve["api"] = map[string]any{"host": "127.0.0.1", "port": apiPort}

	authenticators := config["authenticators"].(map[string]any)
	cookieSession := authenticators["cookie_session"].(map[string]any)["config"].(map[string]any)
	callbackURL, err := url.Parse(cookieSession["check_session_url"].(string))
	if err != nil || callbackURL.Path != "/identity/internal/v1/session" {
		t.Fatal("gateway configuration must use the identity session callback")
	}
	cookieSession["check_session_url"] = backend + callbackURL.RequestURI()
	if bearer, ok := authenticators["bearer_token"].(map[string]any); ok {
		bearerToken := bearer["config"].(map[string]any)
		tokenURL, err := url.Parse(bearerToken["check_session_url"].(string))
		if err != nil || tokenURL.Path != "/oauth/internal/v1/token" {
			t.Fatal("gateway configuration must use the OAuth token callback")
		}
		bearerToken["check_session_url"] = backend + tokenURL.RequestURI()
	}
	serve["prometheus"] = map[string]any{"host": "127.0.0.1", "port": port()}

	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}

	key.Precompute()
	encode := func(n *big.Int) string { return base64.RawURLEncoding.EncodeToString(n.Bytes()) }

	jwk := map[string]string{
		"kty": "RSA",
		"use": "sig",
		"alg": "RS256",
		"kid": uuid.NewString(),
		"n":   encode(key.N),
		"e":   encode(big.NewInt(int64(key.E))),
		"d":   encode(key.D),
		"p":   encode(key.Primes[0]),
		"q":   encode(key.Primes[1]),
		"dp":  encode(key.Precomputed.Dp),
		"dq":  encode(key.Precomputed.Dq),
		"qi":  encode(key.Precomputed.Qinv),
	}

	write := func(path string, value any) {
		t.Helper()
		raw, err := json.Marshal(value)
		if err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, raw, 0600); err != nil {
			t.Fatal(err)
		}
	}

	jwksPath := filepath.Join(configDir, "jwks.json")
	write(jwksPath, map[string]any{"keys": []any{jwk}})

	mutators := config["mutators"].(map[string]any)
	mutators["id_token"].(map[string]any)["config"].(map[string]any)["jwks_url"] = "file://" + jwksPath

	rulesPath := filepath.Join(configDir, "rules.yaml")
	upstreams := strings.NewReplacer(
		"http://tadoku-cli-api.tdk-dev-oathkeeper.svc.cluster.local", backend,
		"http://tadoku-api-internal.tdk-prod-oathkeeper.svc.cluster.local", backend,
	)
	if err := os.WriteFile(rulesPath, []byte(upstreams.Replace(string(rulesRaw))), 0600); err != nil {
		t.Fatal(err)
	}

	config["access_rules"].(map[string]any)["repositories"] = []string{"file://" + rulesPath}
	configPath := filepath.Join(configDir, "oathkeeper.json")
	write(configPath, config)
	rewrittenOnlyAddressesAndKeys(t, configRaw, configPath, rulesRaw, rulesPath, upstreams)

	command := exec.CommandContext(
		t.Context(), resolve(binary), "serve", "--sqa-opt-out", "--config", configPath,
	)

	command.Env = []string{
		"PATH=" + os.Getenv("PATH"),
		"GOMAXPROCS=2",
		`AUTHENTICATORS_COOKIE_SESSION_CONFIG_ADDITIONAL_HEADERS={"Authorization":"Bearer ` + callbackToken + `"}`,
		`AUTHENTICATORS_BEARER_TOKEN_CONFIG_ADDITIONAL_HEADERS={"X-Callback-Authorization":"Bearer ` +
			callbackToken + `"}`,
	}

	logs := new(bytes.Buffer)
	command.Stdout = logs
	command.Stderr = logs
	if err := command.Start(); err != nil {
		t.Fatal(err)
	}

	done := make(chan struct{})
	go func() { _ = command.Wait(); close(done) }()

	t.Cleanup(func() {
		command.Process.Signal(os.Interrupt)

		select {
		case <-done:
		case <-time.After(3 * time.Second):
			command.Process.Kill()
			<-done
		}

		if strings.Contains(logs.String(), "tdk_at_") || strings.Contains(logs.String(), "tdk_oat_") ||
			strings.Contains(logs.String(), "tdk_ort_") || strings.Contains(logs.String(), "tdk_secret_") ||
			(*cookie != "" && strings.Contains(logs.String(), *cookie)) ||
			strings.Contains(logs.String(), callbackToken) {
			t.Error("Oathkeeper logs exposed token or session cookie material")
		}
	})

	proxyURL := "http://" + net.JoinHostPort("127.0.0.1", fmt.Sprint(proxyPort))
	apiURL := "http://" + net.JoinHostPort("127.0.0.1", fmt.Sprint(apiPort))

	client := &http.Client{Timeout: time.Second}
	deadline := time.Now().Add(10 * time.Second)
	for time.Now().Before(deadline) {
		response, err := client.Get(apiURL + "/health/ready")
		if err == nil {
			response.Body.Close()
			if response.StatusCode == 200 {
				return proxyURL, apiURL + "/.well-known/jwks.json"
			}
		}

		select {
		case <-done:
			t.Fatalf("Oathkeeper exited before ready: %s", logs.String())
		default:
		}

		time.Sleep(25 * time.Millisecond)
	}

	t.Fatal("Oathkeeper readiness timed out")
	return "", ""
}

// rewrittenOnlyAddressesAndKeys fails when the local gateway files differ from the rendered ones outside listener and
// upstream addresses, ports and signing keys, so matching, authenticators, mutators and logging run as rendered. The
// rules may differ only at upstream.url, the configuration only at the listed address and key fields.
func rewrittenOnlyAddressesAndKeys(
	t *testing.T,
	renderedConfig []byte,
	configPath string,
	renderedRules []byte,
	rulesPath string,
	upstreams *strings.Replacer,
) {
	t.Helper()
	parse := func(raw []byte) (value any) {
		t.Helper()
		if err := yaml.Unmarshal(raw, &value); err != nil {
			t.Fatal(err)
		}
		return value
	}
	read := func(path string) []byte {
		t.Helper()
		raw, err := os.ReadFile(path)
		if err != nil {
			t.Fatal(err)
		}
		return raw
	}

	expectedRules, _ := parse(renderedRules).([]any)
	for _, rule := range expectedRules {
		if upstream, ok := rule.(map[string]any)["upstream"].(map[string]any); ok {
			if address, ok := upstream["url"].(string); ok {
				upstream["url"] = upstreams.Replace(address)
			}
		}
	}
	if !reflect.DeepEqual(expectedRules, parse(read(rulesPath))) {
		t.Fatalf("the local gateway rules differ from the render outside upstream.url")
	}

	rendered, local := parse(renderedConfig).(map[string]any), parse(read(configPath)).(map[string]any)
	for _, config := range []map[string]any{rendered, local} {
		serve, _ := config["serve"].(map[string]any)
		for _, listener := range []string{"proxy", "api", "prometheus"} {
			if fields, ok := serve[listener].(map[string]any); ok {
				delete(fields, "host")
				delete(fields, "port")
				if len(fields) == 0 {
					delete(serve, listener)
				}
			}
		}
		authenticators := config["authenticators"].(map[string]any)
		delete(authenticators["cookie_session"].(map[string]any)["config"].(map[string]any), "check_session_url")
		if bearer, ok := authenticators["bearer_token"].(map[string]any); ok {
			delete(bearer["config"].(map[string]any), "check_session_url")
		}
		delete(config["mutators"].(map[string]any)["id_token"].(map[string]any)["config"].(map[string]any), "jwks_url")
		delete(config["access_rules"].(map[string]any), "repositories")
	}
	if !reflect.DeepEqual(rendered, local) {
		t.Fatalf(
			"the local gateway rewrote more than addresses, ports and signing keys:\nrendered %v\nlocal    %v",
			rendered,
			local,
		)
	}
}

func renderedEmailGateway(t *testing.T, path string) ([]byte, []byte) {
	t.Helper()
	raw, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}

	decoder := yaml.NewDecoder(bytes.NewReader(raw))
	var config, rules []byte
	for {
		var document struct {
			Kind string
			Data map[string]string
		}
		err := decoder.Decode(&document)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			t.Fatal(err)
		}
		if document.Kind != "ConfigMap" {
			continue
		}

		if value := document.Data["config.yaml"]; value != "" {
			config = []byte(value)
		}
		if value := document.Data["access-rules.json"]; value != "" {
			rules = []byte(value)
		}
	}
	if len(config) == 0 || len(rules) == 0 {
		t.Fatal("Helm render must contain Oathkeeper config and access rules")
	}
	return config, rules
}
