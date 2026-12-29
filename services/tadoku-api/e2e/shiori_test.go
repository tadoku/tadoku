package e2e_test

import (
	"context"
	"crypto/rand"
	"errors"
	"fmt"
	"net/http"
	"net/url"
	"os"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/tadoku/tadoku/services/shiori/bot"
)

// TestShiori runs the Shiori bot's commands, without Discord, against the API through Oathkeeper in a branch tenant:
// it links two users by the device grant, adds a log for each, survives a refresh, and unlinks one without touching
// the other. Tokens are stored encrypted, and a connection the user removed in Tadoku unlinks on the next command.
// A log without a language or activity takes them, and its unit, from the user's last saved log; unlinking, or linking
// another Tadoku account, forgets it.
func TestShiori(t *testing.T) {
	g := startOAuthGateway(t)
	owner, alice, bob, carol := g.user(true), g.user(true), g.user(true), g.user(true)
	ownerCookie, aliceCookie, bobCookie, carolCookie := g.signIn(owner), g.signIn(alice), g.signIn(bob), g.signIn(carol)
	g.account("Shiori", "POST", "/api/internal/identity/oauth/apps", ownerCookie,
		`{"name":"Shiori","scopes":["profile:read","logs:write"],"server":true,"redirect_uris":[]}`, 201)
	shioriID, clientID := g.clientID("Shiori")
	setSecret(t, shioriID)

	pool := shioriDatabase(t)
	key := make([]byte, 32)
	rand.Read(key)
	store, err := bot.OpenStore(t.Context(), pool, key)
	if err != nil {
		t.Fatal(err)
	}
	client := &http.Client{Timeout: 30 * time.Second, Transport: branchTransport{g.proxyURL}}
	shiori, err := bot.New(t.Context(), bot.Config{
		Issuer: gatewayIssuer, API: "https://gateway-0123abcd.tadoku.lab/api/v1",
		ClientID: clientID, ClientSecret: knownSecret, HTTP: client,
	}, store)
	if err != nil {
		t.Fatal(err)
	}

	// Decide each code in order, then let independent Discord users wait out the poll interval together.
	type linkResult struct {
		user bot.User
		err  error
	}
	var polls sync.WaitGroup
	t.Cleanup(polls.Wait)
	link := func(discordID, cookie string, allow bool) *linkResult {
		t.Helper()
		started, err := shiori.StartLink(t.Context(), discordID)
		if err != nil {
			t.Fatalf("%s: start link: %v", discordID, err)
		}
		if started.VerificationURI != gatewayIssuer+"/device" || started.UserCode == "" {
			t.Fatalf("%s: device authorization %+v", discordID, started)
		}
		g.account(discordID+": decide", "POST", "/api/internal/identity/oauth/device", cookie,
			fmt.Sprintf(`{"user_code":%q,"allow":%t}`, started.UserCode, allow), 204)
		result := &linkResult{}
		polls.Go(func() {
			result.user, result.err = shiori.FinishLink(t.Context(), discordID, started)
		})
		return result
	}
	entry := bot.Draft{Language: "japanese", Activity: "READING", Amount: "3", Unit: "pages", Description: "Shiori"}
	logAs := func(name, discordID string, entry bot.Draft, want uuid.UUID) bot.Log {
		t.Helper()
		saved, _, err := shiori.Log(t.Context(), discordID, entry)
		if err != nil {
			t.Fatalf("%s: log: %v", name, err)
		}
		var owner uuid.UUID
		err = api.db.Pool.QueryRow(t.Context(), `select user_id
			from logs
			where tenant = $1
				and id = $2`, g.key.String(), saved.ID).Scan(&owner)
		if err != nil || owner != want || saved.Score <= 0 || saved.Language.Name == "" {
			t.Fatalf("%s: log %+v saved for %v (err %v), want %v with a score", name, saved, owner, err, want)
		}
		if want := "https://gateway-0123abcd.tadoku.lab/logs/" + saved.ID; saved.URL != want {
			t.Fatalf("%s: log URL %q, want %q", name, saved.URL, want)
		}
		return saved
	}
	wantProblem := func(name, discordID string, entry bot.Draft, want string) {
		t.Helper()
		if _, _, err := shiori.Log(t.Context(), discordID, entry); !errors.Is(err, bot.Problem(want)) {
			t.Fatalf("%s: err %v, want %q", name, err, want)
		}
	}
	stored := func(discordID string) (access, refresh []byte) {
		t.Helper()
		err := pool.QueryRow(t.Context(), `select access_token, refresh_token
			from links
			where discord_user_id = $1`, discordID).Scan(&access, &refresh)
		if err != nil {
			t.Fatalf("%s: stored tokens: %v", discordID, err)
		}
		return access, refresh
	}

	denied := link("denier", aliceCookie, false)
	aliceLink := link("alice#1", aliceCookie, true)
	bobLink := link("bob#2", bobCookie, true)
	ownerLink := link("owner#3", ownerCookie, true)
	polls.Wait()
	if err := denied.err; err == nil || !strings.Contains(err.Error(), "access_denied") {
		t.Fatalf("denied link: err %v, want access_denied", err)
	}
	if _, _, err := shiori.Log(t.Context(), "denier", entry); !errors.Is(err, bot.ErrNotLinked) {
		t.Fatalf("denied link stored a connection: err %v", err)
	}
	if err := ownerLink.err; err != nil {
		t.Fatalf("link owner#3: %v", err)
	}
	logAs("owner#3: first log", "owner#3", entry, owner)

	for _, each := range []struct {
		discordID string
		result    *linkResult
		user      uuid.UUID
	}{{"alice#1", aliceLink, alice}, {"bob#2", bobLink, bob}} {
		linked, err := each.result.user, each.result.err
		if err != nil || linked.ID != each.user.String() || linked.DisplayName != "Token Reader" {
			t.Fatalf("%s: linked %+v (err %v), want %v", each.discordID, linked, err, each.user)
		}
		wantProblem(each.discordID+": log before any saved log", each.discordID, bot.Draft{Minutes: "10"},
			"Add a language and an activity.")
		logAs(each.discordID+": first log", each.discordID, entry, each.user)
		access, refresh := stored(each.discordID)
		if strings.Contains(string(access), "tdk_oat_") || strings.Contains(string(refresh), "tdk_ort_") {
			t.Fatalf("%s: tokens stored in the clear", each.discordID)
		}
	}

	accessBefore, refreshBefore := stored("alice#1")
	if _, err := pool.Exec(t.Context(), `update links
		set expires_at = now() - interval '1 minute'
		where discord_user_id = 'alice#1'`); err != nil {
		t.Fatal(err)
	}
	logAs("alice#1: log after the access token expired", "alice#1", entry, alice)
	accessAfter, refreshAfter := stored("alice#1")
	if string(accessAfter) == string(accessBefore) || string(refreshAfter) == string(refreshBefore) {
		t.Fatal("alice#1: the refresh's rotated tokens were not stored")
	}
	logAs("alice#1: log with the stored refreshed tokens", "alice#1", entry, alice)
	repeat := logAs("alice#1: log with only an amount", "alice#1", bot.Draft{Amount: "7"}, alice)
	if repeat.Language.Code != "jpn" || repeat.Activity.ID != 1 || repeat.Unit == nil || repeat.Unit.Key != "pages" ||
		*repeat.Amount != 7 {
		t.Fatalf("alice#1: log with only an amount saved %+v, want 7 pages of Japanese reading", repeat)
	}
	for _, amount := range []string{"", "1 200", "1,200", "1,5"} {
		want := "Enter the amount as a number like 1200 or 1.5."
		if amount == "" {
			want = "Add an amount for the unit."
		}
		_, fix, err := shiori.Log(t.Context(), "alice#1", bot.Draft{Amount: amount, Unit: "pages"})
		if !errors.Is(err, bot.Problem(want)) || fix.Amount != amount || fix.Unit != "pages" {
			t.Fatalf("amount %q in pages: Fix got %+v, err %v, want original fields and %q", amount, fix, err, want)
		}
	}
	wantProblem("alice#1: unit that doesn't fit the last activity", "alice#1",
		bot.Draft{Activity: "Listening", Amount: "7"}, "Add a unit to the amount.")

	if unlinked, err := shiori.Unlink(t.Context(), "alice#1"); err != nil || !unlinked {
		t.Fatalf("unlink alice#1: %v (unlinked %t)", err, unlinked)
	}
	grantEnded := func(user uuid.UUID) bool {
		t.Helper()
		var ended bool
		err := api.db.Pool.QueryRow(t.Context(), `select revoked_at is not null
			from oauth_grants
			where tenant = $1
				and user_id = $2
				and app_id = $3`, g.key.String(), user, shioriID).Scan(&ended)
		if err != nil {
			t.Fatal(err)
		}
		return ended
	}
	if !grantEnded(alice) || grantEnded(bob) {
		t.Fatalf("unlink alice#1: alice's grant ended %t, bob's %t; want only alice's",
			grantEnded(alice), grantEnded(bob))
	}
	if _, _, err := shiori.Log(t.Context(), "alice#1", entry); !errors.Is(err, bot.ErrNotLinked) {
		t.Fatalf("alice#1 still linked after unlink: err %v", err)
	}
	if unlinked, err := shiori.Unlink(t.Context(), "alice#1"); err != nil || unlinked {
		t.Fatalf("second unlink of alice#1: %v (unlinked %t)", err, unlinked)
	}
	aliceRelink := link("alice#1", aliceCookie, true)
	ownerRelink := link("owner#3", carolCookie, true)
	polls.Wait()
	if err := aliceRelink.err; err != nil {
		t.Fatalf("relink alice#1: %v", err)
	}
	wantProblem("alice#1: log after relinking", "alice#1", bot.Draft{Amount: "7"}, "Add a language and an activity.")
	if unlinked, err := shiori.Unlink(t.Context(), "alice#1"); err != nil || !unlinked {
		t.Fatalf("unlink relinked alice#1: %v (unlinked %t)", err, unlinked)
	}
	logAs("bob#2: log after alice#1 unlinked", "bob#2", entry, bob)

	appPath := "/api/internal/identity/oauth/connections/" + url.PathEscape(shioriID)
	g.account("bob removes Shiori in Connected apps", "DELETE", appPath, bobCookie, "", 204)
	if _, _, err := shiori.Log(t.Context(), "bob#2", entry); !errors.Is(err, bot.ErrNotLinked) {
		t.Fatalf("bob#2: log after removing the app: err %v, want not linked", err)
	}
	if err := ownerRelink.err; err != nil {
		t.Fatalf("relink owner#3 to carol: %v", err)
	}
	wantProblem("owner#3: log after relinking to another account", "owner#3", bot.Draft{Amount: "7"},
		"Add a language and an activity.")
	if unlinked, err := shiori.Unlink(t.Context(), "owner#3"); err != nil || !unlinked {
		t.Fatalf("unlink owner#3: %v (unlinked %t)", err, unlinked)
	}

	var left int
	if err := pool.QueryRow(t.Context(), "select count(*) from links").Scan(&left); err != nil || left != 0 {
		t.Fatalf("links left %d (err %v), want none", left, err)
	}
}

// shioriDatabase creates an empty database for Shiori's store on the test server and drops it after the test.
func shioriDatabase(t *testing.T) *pgxpool.Pool {
	t.Helper()
	name := "shiori_" + strings.ReplaceAll(uuid.NewString(), "-", "")
	if _, err := api.db.Pool.Exec(t.Context(), "create database "+pgx.Identifier{name}.Sanitize()); err != nil {
		t.Fatal(err)
	}
	address, err := url.Parse(os.Getenv("TADOKU_TEST_POSTGRES_URL"))
	if err != nil {
		t.Fatal(err)
	}
	address.Path = "/" + name
	pool, err := pgxpool.New(t.Context(), address.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		pool.Close()
		_, _ = api.db.Pool.Exec(context.Background(), "drop database "+pgx.Identifier{name}.Sanitize()+" with (force)")
	})
	return pool
}
