package e2e_test

import (
	"context"
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"log/slog"
	"net/http"
	"net/url"
	"strings"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
)

func TestIdentityGeneratedRecoveryJourney(t *testing.T) {
	resetIdentity(t)
	if err := resetRelationships(
		t.Context(),
		api.db.Pool,
		"testdata/journeys/relationships.json",
	); err != nil {
		t.Fatal(err)
	}
	old := identityRequest(t, api.handler, "tadoku/prod", "POST", "/identity/login",
		`{"email":"reader@example.test","password":"Fixture-login-482!"}`, "", nil)
	requireIdentityStatus(t, old, http.StatusOK)
	oldCookie := old.Result().Cookies()[0].String()

	logger := slog.New(slog.NewTextHandler(t.Output(), &slog.HandlerOptions{Level: slog.LevelError}))
	router, _, err := newTestRouterWithLogger(t.Context(), api.db.AppPool, api.db.AppPool, logger)
	if err != nil {
		t.Fatal(err)
	}
	recovery := sharedRouter{next: router}
	destination := "https://admin.tadoku.lab/users?view=mine&sort=new#account"
	for n := 0; n < 2; n++ {
		body, _ := json.Marshal(map[string]string{"email": "READER@EXAMPLE.TEST", "return_to": destination})
		started := time.Now()
		response := identityRequest(t, recovery, "tadoku/prod", "POST", "/identity/recovery", string(body), "", nil)
		t.Logf("recovery request %d took %s", n+1, time.Since(started))
		requireIdentityStatus(t, response, http.StatusAccepted)
	}

	scope, err := jobqueue.AllTenantsExcept(jobqueue.WorkerComponent)
	if err != nil {
		t.Fatal(err)
	}
	application := emailWorker(t, emailService(), api.db.AppPool, scope)
	atFixtureInstant(t, func() {
		ctx, cancel := context.WithCancel(t.Context())
		done := make(chan error, 1)
		go func() { done <- application.Run(ctx) }()
		defer func() {
			cancel()
			if err := <-done; err != nil {
				t.Error(err)
			}
		}()
		deadline := time.Now().Add(10 * time.Second)
		for {
			var held int
			err := api.db.Pool.QueryRow(t.Context(), `select count(*)
				from emails e
				join jobs j on j.tenant = e.tenant
				  and j.payload->>'email_id' = e.id::text
				where e.tenant = 'tadoku/prod'
				  and e.status = 'held'
				  and j.state = 'completed'`).Scan(&held)
			if err != nil {
				t.Fatal(err)
			}
			if held == 2 {
				break
			}
			if time.Now().After(deadline) {
				t.Fatal("recovery jobs did not hold both messages")
			}
			time.Sleep(10 * time.Millisecond)
		}

	})

	tokens := emailTokens(t)
	raw := emailRequest(t, tokens["admin"], "GET", "/emails?template=account.recovery&status=held", "", 200)
	var page struct {
		Emails []struct {
			ID string `json:"id"`
		} `json:"emails"`
	}
	if err := json.Unmarshal(raw, &page); err != nil || len(page.Emails) != 2 {
		t.Fatal("authorized held recovery email listing failed")
	}
	var link *url.URL
	for i, item := range page.Emails {
		raw := emailRequest(t, tokens["admin"], "GET", "/emails/"+item.ID, "", 200)
		var message struct {
			Params map[string]string `json:"params"`
			Status string            `json:"status"`
		}
		if err := json.Unmarshal(raw, &message); err != nil || message.Status != "held" {
			t.Fatal("held email detail invalid")
		}
		parsed, err := url.Parse(message.Params["recovery_url"])
		if err != nil || parsed.Host != "tadoku.lab" || parsed.Query().Get("return_to") != destination {
			t.Fatal("generated recovery link lost its tenant or continuation")
		}
		token := strings.TrimPrefix(parsed.Path, "/api/internal/identity/recovery/")
		digest := sha256.Sum256([]byte(token))
		var matches int
		err = api.db.Pool.QueryRow(t.Context(), `select count(*)
			from recovery_tokens
			where tenant = 'tadoku/prod'
			  and token_hash = $1`, hex.EncodeToString(digest[:])).Scan(&matches)
		if err != nil || matches != 1 {
			t.Fatal("generated token does not match its stored SHA-256")
		}
		if i == 0 {
			link = parsed
		}
	}

	path := strings.TrimPrefix(link.EscapedPath(), "/api/internal") + "?" + link.RawQuery
	response := identityRequest(t, api.handler, "tadoku/prod", "GET", path, "", "", nil)
	requireIdentityStatus(t, response, http.StatusSeeOther)
	cookie := response.Result().Cookies()[0]
	if !cookie.Secure || !cookie.HttpOnly || cookie.SameSite != http.SameSiteLaxMode {
		t.Fatal("insecure recovery session")
	}
	location, err := url.Parse(response.Header().Get("Location"))
	if err != nil ||
		location.Scheme != "https" ||
		location.Host != "account.tadoku.lab" ||
		location.Path != "/" ||
		location.Query().Get("edit") != "password" ||
		location.Query().Get("return_to") != destination ||
		len(location.String()) > 2048 {
		t.Error("consumption must open the tenant's Settings Password editor with an intact continuation")
	}
	response = identityRequest(t, api.handler, "tadoku/prod", "GET", "/identity/session", "", oldCookie, nil)
	if identityView(t, response).Account != nil {
		t.Fatal("old session survived recovery")
	}
	var unused int
	err = api.db.Pool.QueryRow(t.Context(), `select count(*)
		from recovery_tokens
		where tenant = 'tadoku/prod'
		  and used_at is null`).Scan(&unused)
	if err != nil || unused != 0 {
		t.Fatal("recovery left a usable sibling token")
	}
	response = identityRequest(t, api.handler, "tadoku/prod", "GET", path, "", "", nil)
	requireIdentityStatus(t, response, http.StatusSeeOther)
	refused := "https://account.tadoku.lab/recovery?error=invalid_recovery_token&return_to=" +
		url.QueryEscape(destination)
	if response.Header().Get("Location") != refused || response.Header().Get("Set-Cookie") != "" {
		t.Error("used link must open the tenant's recovery page signed out, with its continuation")
	}
	response = identityRequest(t, api.handler, "tadoku/prod", "PUT", "/identity/settings/password",
		`{"password":"Replacement-839!"}`, cookie.String(), nil)
	requireIdentityStatus(t, response, http.StatusNoContent)
	response = identityRequest(t, api.handler, "tadoku/prod", "POST", "/identity/login",
		`{"email":"reader@example.test","password":"Replacement-839!"}`, "", nil)
	requireIdentityStatus(t, response, http.StatusOK)
	response = identityRequest(t, api.handler, "tadoku/prod", "POST", "/identity/login",
		`{"email":"reader@example.test","password":"Fixture-login-482!"}`, "", nil)
	requireIdentityStatus(t, response, http.StatusUnauthorized)
}

func TestIdentityRecoverySettingsLocationBounds(t *testing.T) {
	t.Parallel()
	first := newIdentityScenario(t)
	prefix := "https://tadoku.lab/?q="
	limit := 2048 - len(recoveryLocation(t, first, "identity-a")+"&return_to=") - len(url.QueryEscape(prefix))
	boundary := prefix + strings.Repeat("a", limit)
	fitsWithoutEditor := boundary + strings.Repeat("a", len("edit=password&"))
	for i, destination := range []string{"", "https://admin.tadoku.app/users?a=1&b=2#here", boundary} {
		s := first
		if i > 0 {
			s = newIdentityScenario(t)
		}
		token := s.seedRecoveryToken(t, "identity-a", 'a', fixtureInstant.Add(time.Hour), nil)
		path := "/identity/recovery/" + token
		if destination != "" {
			path += "?return_to=" + url.QueryEscape(destination)
		}
		response := s.identityRequest(t, api.handler, "identity-a", "GET", path, "", "", nil)
		requireIdentityStatus(t, response, http.StatusSeeOther)
		want := recoveryLocation(t, s, "identity-a")
		if destination != "" {
			want += "&return_to=" + url.QueryEscape(destination)
		}
		if response.Header().Get("Location") != want || len(want) > 2048 {
			t.Error("Settings URL or continuation changed")
		}
		response = s.identityRequest(t, api.handler, "identity-a", "GET", path, "", "", nil)
		requireInvalidRecoveryLink(t, s, "identity-a", response, destination)
	}
	for _, destination := range []string{
		fitsWithoutEditor,
		boundary + "a",
		prefix + strings.Repeat("a", 2048-len(prefix)),
		prefix + strings.Repeat("&", 2048-len(prefix)),
		"https://evil.test/",
		"https://foreign.example/",
	} {
		s := newIdentityScenario(t)
		token := s.seedRecoveryToken(t, "identity-a", 'a', fixtureInstant.Add(time.Hour), nil)
		for _, email := range []string{"reader@example.test", "unknown@example.test"} {
			body, _ := json.Marshal(map[string]string{"email": email, "return_to": destination})
			response := s.identityRequest(t, api.handler, "identity-a", "POST", "/identity/recovery", string(body),
				"", nil)
			if response.Code != http.StatusBadRequest ||
				!strings.Contains(response.Body.String(), `"code":"invalid_return_to"`) {
				t.Fatalf("%d-byte return_to: status=%d body=%s, want 400 invalid_return_to",
					len(destination), response.Code, response.Body)
			}
		}
		response := s.identityRequest(t, api.handler, "identity-a", "GET",
			"/identity/recovery/"+token+"?return_to="+url.QueryEscape(destination), "", "", nil)
		requireIdentityStatus(t, response, http.StatusBadRequest)
		response = s.identityRequest(t, api.handler, "identity-a", "GET", "/identity/recovery/"+token, "", "", nil)
		requireIdentityStatus(t, response, http.StatusSeeOther)
	}

	s := newPairedIdentityScenario(t)
	token := s.seedRecoveryToken(t, "identity-a", 'b', fixtureInstant.Add(time.Hour), nil)
	response := s.identityRequest(t, api.handler, "identity-b", "GET", "/identity/recovery/"+token, "", "", nil)
	requireInvalidRecoveryLink(t, s, "identity-b", response, "")
}
