package e2e_test

import (
	"context"
	"encoding/json"
	"errors"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"golang.org/x/oauth2"
)

// TestOAuthInterop signs in with golang.org/x/oauth2, unmodified and configured only from the RFC 8414 metadata
// document: a server app by redirect and an app without a secret through the code page. Each exchanges its code,
// calls /api/v1, refreshes, revokes and then reads the standard error the library parses. The server app then signs
// in again with the library's device flow. The server app uses the secret its owner was shown: the one from creating
// the app, then a regenerated one for the device flow.
func TestOAuthInterop(t *testing.T) {
	g := startOAuthGateway(t)
	owner, user := g.user(true), g.user(true)
	ownerCookie, userCookie := g.signIn(owner), g.signIn(user)
	_, createdBot := g.account("server app", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Bot","scopes":["profile:read"],"server":true,"redirect_uris":["`+botRedirect+`"]}`, 201)
	g.account("app without a secret", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"CLI","scopes":["profile:read"],"server":false,"redirect_uris":[]}`, 201)
	botID, bot := g.clientID("Bot")
	_, cli := g.clientID("CLI")
	botSecret := clientSecret(t, createdBot)

	browser := &http.Client{Timeout: 3 * time.Second, Transport: branchTransport{g.proxyURL}}
	ctx := context.WithValue(t.Context(), oauth2.HTTPClient, browser)
	var metadata struct {
		AuthorizationEndpoint       string `json:"authorization_endpoint"`
		TokenEndpoint               string `json:"token_endpoint"`
		DeviceAuthorizationEndpoint string `json:"device_authorization_endpoint"`
		RevocationEndpoint          string `json:"revocation_endpoint"`
	}
	response, err := browser.Get(gatewayIssuer + "/.well-known/oauth-authorization-server")
	if err != nil {
		t.Fatal(err)
	}
	err = json.NewDecoder(response.Body).Decode(&metadata)
	response.Body.Close()
	if err != nil {
		t.Fatal(err)
	}

	for _, app := range []struct {
		name, clientID, secret, redirect string
		style                            oauth2.AuthStyle
	}{
		{"server app by redirect", bot, botSecret, botRedirect, oauth2.AuthStyleAutoDetect},
		{"app without a secret on the code page", cli, "", gatewayCodePage, oauth2.AuthStyleInParams},
	} {
		config := &oauth2.Config{
			ClientID:     app.clientID,
			ClientSecret: app.secret,
			Endpoint: oauth2.Endpoint{AuthURL: metadata.AuthorizationEndpoint, TokenURL: metadata.TokenEndpoint,
				AuthStyle: app.style},
			RedirectURL: app.redirect,
			Scopes:      []string{"profile:read"},
		}
		verifier := oauth2.GenerateVerifier()
		start, err := url.Parse(config.AuthCodeURL("interop-state", oauth2.S256ChallengeOption(verifier)))
		if err != nil {
			t.Fatal(err)
		}

		token, err := config.Exchange(ctx, g.allow(userCookie, start.RawQuery), oauth2.VerifierOption(verifier))
		if err != nil {
			t.Fatalf("%s: exchange: %v", app.name, err)
		}
		me(t, g, app.name+": access token", oauth2.NewClient(ctx, oauth2.StaticTokenSource(token)), 200)

		token.Expiry = time.Now().Add(-time.Minute)
		refreshed, err := config.TokenSource(ctx, token).Token()
		if err != nil || refreshed.AccessToken == token.AccessToken || refreshed.RefreshToken == token.RefreshToken {
			t.Fatalf("%s: refresh did not rotate both tokens (err %v)", app.name, err)
		}
		me(t, g, app.name+": refreshed token", oauth2.NewClient(ctx, oauth2.StaticTokenSource(refreshed)), 200)

		revoke := url.Values{"token": {refreshed.RefreshToken}, "token_type_hint": {"refresh_token"}}
		if app.secret == "" {
			revoke.Set("client_id", app.clientID)
		}
		request, err := http.NewRequestWithContext(ctx, "POST", metadata.RevocationEndpoint,
			strings.NewReader(revoke.Encode()))
		if err != nil {
			t.Fatal(err)
		}
		request.Header.Set("Content-Type", "application/x-www-form-urlencoded")
		if app.secret != "" {
			request.SetBasicAuth(url.QueryEscape(app.clientID), url.QueryEscape(app.secret))
		}
		revoked, err := browser.Do(request)
		if err != nil {
			t.Fatal(err)
		}
		revoked.Body.Close()
		if revoked.StatusCode != 200 {
			t.Errorf("%s: revoke status=%d, want 200", app.name, revoked.StatusCode)
		}
		me(t, g, app.name+": revoked token", oauth2.NewClient(ctx, oauth2.StaticTokenSource(refreshed)), 401)

		refreshed.Expiry = time.Now().Add(-time.Minute)
		_, err = config.TokenSource(ctx, refreshed).Token()
		var retrieve *oauth2.RetrieveError
		if !errors.As(err, &retrieve) || retrieve.ErrorCode != "invalid_grant" {
			t.Errorf("%s: refresh after revoke: %v, want the library to report invalid_grant", app.name, err)
		}
	}

	_, regenerated := g.account("regenerate the secret", "POST",
		"/api/internal/identity/oauth/apps/"+botID+"/secret", ownerCookie, "", 200)
	botSecret = clientSecret(t, regenerated)
	device := &oauth2.Config{
		ClientID:     bot,
		ClientSecret: botSecret,
		Endpoint: oauth2.Endpoint{DeviceAuthURL: metadata.DeviceAuthorizationEndpoint, TokenURL: metadata.TokenEndpoint,
			AuthStyle: oauth2.AuthStyleInHeader},
		Scopes: []string{"profile:read"},
	}
	started, err := device.DeviceAuth(ctx, oauth2.SetAuthURLParam("client_secret", botSecret))
	if err != nil {
		t.Fatalf("device authorization: %v", err)
	}
	g.account("device sign-in: allow", "POST", devicePath, userCookie,
		`{"user_code":"`+started.UserCode+`","allow":true}`, 204)
	token, err := device.DeviceAccessToken(ctx, started)
	if err != nil {
		t.Fatalf("device token: %v", err)
	}
	me(t, g, "device sign-in: access token", oauth2.NewClient(ctx, oauth2.StaticTokenSource(token)), 200)
}

// clientSecret reads the client secret an app answer shows its owner.
func clientSecret(t *testing.T, answer string) string {
	t.Helper()
	var app struct {
		ClientSecret string `json:"client_secret"`
	}
	if err := json.Unmarshal([]byte(answer), &app); err != nil || app.ClientSecret == "" {
		t.Fatalf("app answer %s has no client secret: %v", answer, err)
	}
	return app.ClientSecret
}

// me calls GET /api/v1/me with client and wants status.
func me(t *testing.T, g *oauthGateway, name string, client *http.Client, want int) {
	t.Helper()
	response, err := client.Get("https://gateway-0123abcd.tadoku.lab/api/v1/me")
	if err != nil {
		t.Fatal(err)
	}
	response.Body.Close()
	g.t.Logf("case=%s status=%d want=%d", name, response.StatusCode, want)
	if response.StatusCode != want {
		t.Errorf("%s: GET /api/v1/me status=%d, want %d", name, response.StatusCode, want)
	}
}

// branchTransport sends a request for a host of the branch gateway-0123abcd to the local Oathkeeper, as DNS and TLS
// would, naming the branch in X-Dev-Branch.
type branchTransport struct{ proxyURL string }

func (b branchTransport) RoundTrip(request *http.Request) (*http.Response, error) {
	proxy, err := url.Parse(b.proxyURL)
	if err != nil {
		return nil, err
	}
	request = request.Clone(request.Context())
	request.Host = strings.TrimPrefix(request.URL.Host, "gateway-0123abcd.")
	request.URL.Scheme, request.URL.Host = proxy.Scheme, proxy.Host
	request.Header.Set("X-Dev-Branch", "gateway-0123abcd")
	return http.DefaultTransport.RoundTrip(request)
}
