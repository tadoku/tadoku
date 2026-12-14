package main

import (
	"crypto/sha256"
	"encoding/hex"
	"encoding/json"
	"io"
	"os"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

type issuedOAuthToken struct {
	AccessToken string    `json:"access_token"`
	TokenID     uuid.UUID `json:"token_id"`
	AppID       uuid.UUID `json:"app_id"`
	ExpiresAt   time.Time `json:"expires_at"`
}

func oauthTokenDatabase(t *testing.T) (*testpostgres.Database, uuid.UUID) {
	t.Helper()

	db := accessTokenDatabase(t)
	userID := uuid.New()
	_, err := db.Pool.Exec(t.Context(), `
		with fixture_user as (
			insert into users (tenant, id, display_name)
			values ('e2e/tokens-0123abcd', $1, 'Token User')
			returning tenant, id
		)
		insert into accounts (tenant, user_id, email, email_normalized, password_hash)
		select tenant, id, 'token-user@example.test', 'token-user@example.test', 'synthetic-hash'
		from fixture_user`,
		userID,
	)
	if err != nil {
		t.Fatal(err)
	}

	return db, userID
}

func oauthTokenCommand(t *testing.T, args ...string) (string, error) {
	t.Helper()

	read, write, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}

	previous := os.Stdout
	os.Stdout = write
	defer func() { os.Stdout = previous; read.Close() }()

	err = run(t.Context(), append([]string{"oauth-token"}, args...))
	write.Close()

	raw, readErr := io.ReadAll(read)
	if readErr != nil {
		t.Fatal(readErr)
	}

	return strings.TrimSpace(string(raw)), err
}

func issueOAuthToken(t *testing.T, args ...string) issuedOAuthToken {
	t.Helper()

	output, err := oauthTokenCommand(t, append([]string{"issue", "--tenant", "e2e/tokens-0123abcd"}, args...)...)
	if err != nil {
		t.Fatalf("issue %v: %v", args, err)
	}

	var issued issuedOAuthToken
	if err := json.Unmarshal([]byte(output), &issued); err != nil {
		t.Fatalf("issue printed %q: %v", output, err)
	}

	return issued
}

func TestOAuthTokenRefusesOutsideDevelopment(t *testing.T) {
	db, userID := oauthTokenDatabase(t)

	t.Setenv("TENANT_PRODUCTION", "true")
	_, err := oauthTokenCommand(t, "issue", "--tenant", "e2e/tokens-0123abcd", "--user", userID.String(),
		"--scope", "logs:read")
	if err == nil || !strings.Contains(err.Error(), "production") {
		t.Errorf("issue with TENANT_PRODUCTION=true: %v, want a production refusal", err)
	}

	t.Setenv("TENANT_PRODUCTION", "false")
	t.Setenv("TENANT_POSTGRES_HOST", "tadoku-db.tdk-prod-data")
	_, err = oauthTokenCommand(t, "issue", "--tenant", "e2e/tokens-0123abcd", "--user", userID.String(),
		"--scope", "logs:read")
	if err == nil || !strings.Contains(err.Error(), "development database") {
		t.Errorf("issue against a non-development database host: %v, want a refusal", err)
	}

	var apps int
	if err := db.Pool.QueryRow(t.Context(), "select count(*) from oauth_apps").Scan(&apps); err != nil || apps != 0 {
		t.Errorf("refused issue stored %d apps (error %v), want none", apps, err)
	}
}

func TestOAuthTokenRefusesInvalidRequests(t *testing.T) {
	db, userID := oauthTokenDatabase(t)
	issued := issueOAuthToken(t, "--user", userID.String(), "--scope", "logs:read")

	for name, args := range map[string][]string{
		"no scope":           {"issue", "--user", userID.String()},
		"reserved scope":     {"issue", "--user", userID.String(), "--scope", "contests:join"},
		"email reader scope": {"issue", "--user", userID.String(), "--scope", "email:read"},
		"blank scope":        {"issue", "--user", userID.String(), "--scope", " "},
		"repeated scope":     {"issue", "--user", userID.String(), "--scope", "logs:read", "--scope", "logs:read"},
		"no user":            {"issue", "--scope", "logs:read"},
		"unknown user":       {"issue", "--user", uuid.NewString(), "--scope", "logs:read"},
		"scope outside the app": {
			"issue", "--user", userID.String(), "--app", issued.AppID.String(), "--scope", "logs:write",
		},
		"unknown app":   {"issue", "--user", userID.String(), "--app", uuid.NewString(), "--scope", "logs:read"},
		"unknown token": {"revoke", "--id", uuid.NewString()},
		"other tenant":  {"revoke", "--id", issued.TokenID.String(), "--tenant", "e2e/other-0123abcd"},
	} {
		args = append(args[:1:1], append([]string{"--tenant", "e2e/tokens-0123abcd"}, args[1:]...)...)
		if output, err := oauthTokenCommand(t, args...); err == nil {
			t.Errorf("%s: succeeded with %q, want an error", name, output)
		}
	}

	var tokens, audits int
	err := db.Pool.QueryRow(t.Context(), `select
		(select count(*) from oauth_tokens where revoked_at is null),
		(select count(*) from moderation_audit_log)`).Scan(&tokens, &audits)
	if err != nil || tokens != 1 || audits != 1 {
		t.Errorf("refused commands left %d live tokens and %d audit entries (error %v), want 1 and 1",
			tokens, audits, err)
	}
}

func TestOAuthTokenIssueAndRevoke(t *testing.T) {
	db, userID := oauthTokenDatabase(t)
	started := time.Now()

	first := issueOAuthToken(t, "--user", userID.String(), "--scope", "logs:read", "--scope", "profile:read")
	if !strings.HasPrefix(first.AccessToken, "tdk_oat_") || first.TokenID == uuid.Nil || first.AppID == uuid.Nil {
		t.Fatalf("issue printed %+v, want a tdk_oat_ token with its token and app IDs", first)
	}
	if first.ExpiresAt.Before(started.Add(59*time.Minute)) || first.ExpiresAt.After(time.Now().Add(time.Hour)) {
		t.Errorf("expires_at=%s, want one hour after issue", first.ExpiresAt)
	}

	hash := sha256.Sum256([]byte(first.AccessToken))
	var stored, kind, owner string
	var scopes, grantScopes, appScopes []string
	err := db.Pool.QueryRow(t.Context(), `
		select t.token_hash, t.kind, t.scopes, g.scopes, a.scopes, a.owner_user_id::text
		from oauth_tokens t
		join oauth_grants g
			on g.tenant = t.tenant
			and g.id = t.grant_id
		join oauth_apps a
			on a.tenant = g.tenant
			and a.id = g.app_id
		where t.id = $1
			and g.user_id = $2
			and g.state = 'active'
			and a.id = $3`,
		first.TokenID, userID, first.AppID,
	).Scan(&stored, &kind, &scopes, &grantScopes, &appScopes, &owner)
	if err != nil {
		t.Fatal(err)
	}
	if stored != hex.EncodeToString(hash[:]) || kind != "access" || owner != userID.String() {
		t.Errorf("stored hash match=%t kind=%s owner=%s, want only the hash of an access token in the user's own app",
			stored == hex.EncodeToString(hash[:]), kind, owner)
	}
	want := "logs:read profile:read"
	if strings.Join(scopes, " ") != want || strings.Join(grantScopes, " ") != want ||
		strings.Join(appScopes, " ") != want {
		t.Errorf("token, grant and app scopes %v %v %v, want [%s] each", scopes, grantScopes, appScopes, want)
	}

	narrower := issueOAuthToken(t, "--user", userID.String(), "--app", first.AppID.String(), "--scope", "logs:read")
	if narrower.AppID != first.AppID || narrower.TokenID == first.TokenID {
		t.Fatalf("issue for the same app returned %+v, want a new token in app %s", narrower, first.AppID)
	}

	var grants int
	err = db.Pool.QueryRow(t.Context(), "select count(*) from oauth_grants").Scan(&grants)
	if err != nil || grants != 1 {
		t.Errorf("two tokens for one user and app made %d grants (error %v), want 1", grants, err)
	}

	for range 2 {
		_, err := oauthTokenCommand(t, "revoke", "--tenant", "e2e/tokens-0123abcd", "--id", narrower.TokenID.String())
		if err != nil {
			t.Fatal(err)
		}
	}

	var live int
	var state string
	err = db.Pool.QueryRow(t.Context(), `select
		(select count(*) from oauth_tokens where revoked_at is null),
		(select state from oauth_grants)`).Scan(&live, &state)
	if err != nil || live != 0 || state != "revoked" {
		t.Errorf("after revoke: %d live tokens, grant %q (error %v), want the whole grant revoked", live, state, err)
	}

	again := issueOAuthToken(t, "--user", userID.String(), "--app", first.AppID.String(), "--scope", "profile:read")
	err = db.Pool.QueryRow(t.Context(), `select
		(select count(*) from oauth_tokens),
		(select state from oauth_grants)`).Scan(&live, &state)
	if err != nil || live != 1 || state != "active" {
		t.Errorf("issue after revoke: %d tokens, grant %q (error %v), want only the new token in a new active grant",
			live, state, err)
	}
	if again.AppID != first.AppID {
		t.Errorf("issue after revoke used app %s, want %s", again.AppID, first.AppID)
	}

	grantScopes = nil
	issueOAuthToken(t, "--user", userID.String(), "--app", first.AppID.String(), "--scope", "logs:read")
	err = db.Pool.QueryRow(t.Context(), "select scopes from oauth_grants").Scan(&grantScopes)
	if err != nil || strings.Join(grantScopes, " ") != "logs:read profile:read" {
		t.Errorf("issue of another scope left grant scopes %v (error %v), want them widened", grantScopes, err)
	}

	_, err = db.Pool.Exec(t.Context(), "update oauth_apps set scopes = '{logs:read}'")
	if err != nil {
		t.Fatal(err)
	}
	issueOAuthToken(t, "--user", userID.String(), "--app", first.AppID.String(), "--scope", "logs:read")
	err = db.Pool.QueryRow(t.Context(), "select scopes from oauth_grants").Scan(&grantScopes)
	if err != nil || strings.Join(grantScopes, " ") != "logs:read" {
		t.Errorf("issue after the app dropped a scope left grant scopes %v (error %v), want only logs:read",
			grantScopes, err)
	}

	_, err = db.Pool.Exec(t.Context(), `update oauth_apps
		set status = 'suspended', status_reason = 'spam', status_changed_at = now()`)
	if err != nil {
		t.Fatal(err)
	}
	out, err := oauthTokenCommand(t, "issue", "--tenant", "e2e/tokens-0123abcd", "--user", userID.String(),
		"--app", first.AppID.String(), "--scope", "logs:read")
	if err == nil {
		t.Errorf("issue for a suspended app printed %q, want a refusal", out)
	}

	rows, err := db.Pool.Query(t.Context(), `select user_id, target_user_id, action, metadata->>'token_id'
		from moderation_audit_log
		where tenant = 'e2e/tokens-0123abcd'
		order by created_at, action`)
	if err != nil {
		t.Fatal(err)
	}
	defer rows.Close()

	var actions []string
	for rows.Next() {
		var actor, subject uuid.UUID
		var action, tokenID string
		if err := rows.Scan(&actor, &subject, &action, &tokenID); err != nil {
			t.Fatal(err)
		}
		if actor != userID || subject != userID || tokenID == "" {
			t.Errorf("%s entry actor=%s subject=%s token=%q, want the user and the token",
				action, actor, subject, tokenID)
		}
		actions = append(actions, action)
	}
	if err := rows.Err(); err != nil {
		t.Fatal(err)
	}
	want = "issue_oauth_token issue_oauth_token revoke_oauth_grant issue_oauth_token issue_oauth_token " +
		"issue_oauth_token"
	if strings.Join(actions, " ") != want {
		t.Errorf("audit actions %v, want %s", actions, want)
	}
}
