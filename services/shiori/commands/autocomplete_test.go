package commands_test

import (
	"context"
	"fmt"
	"log/slog"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/bwmarrin/discordgo"

	"github.com/tadoku/tadoku/services/shiori/commands"
)

// TestAutocomplete checks that every autocomplete gets an answer Discord accepts, a choices array, within Discord's
// three seconds, and that a failure is logged. It covers these failure modes:
//   - no match, sent without the choices field;
//   - an unlinked user, who gets no hint to link;
//   - the user's lock held by a slow /log, so the answer waits on it although the options are cached.
//
// Each autocomplete focuses the language option and must answer within the three seconds with a choices array.
func TestAutocomplete(t *testing.T) {
	tadoku := fakeTadoku(t)
	shiori := newShiori(t, tadoku.URL)
	d := fakeDiscord(t)
	release := sync.OnceFunc(func() { close(tadoku.release) })
	t.Cleanup(release)

	suggest := func(name, user, typed string) []any {
		t.Helper()
		payload := autocomplete(user, typed)
		done := make(chan struct{})
		start := time.Now()
		go func() {
			commands.Handle(t.Context(), shiori, d.session, []byte(payload))
			close(done)
		}()
		select {
		case <-done:
		case <-time.After(4 * time.Second):
			t.Fatalf("%s: no answer within Discord's three seconds", name)
		}
		if took := time.Since(start); took > 3*time.Second {
			t.Errorf("%s: answered after %v, past Discord's three seconds", name, took)
		}
		calls := d.take()
		if len(calls) != 1 || calls[0].Method != "POST" || calls[0].Path != "/api/interactions/i/t/callback" ||
			calls[0].Body["type"] != 8.0 {
			t.Fatalf("%s: calls %+v, want one autocomplete result", name, calls)
		}
		choices, ok := calls[0].Body["data"].(map[string]any)["choices"].([]any)
		if !ok {
			t.Fatalf("%s: answer %v has no choices array", name, calls[0].Body)
		}
		return choices
	}

	if choices := suggest("a match", "alice", "jap"); len(choices) != 1 ||
		choices[0].(map[string]any)["name"] != "Japanese" || choices[0].(map[string]any)["value"] != "jpn" {
		t.Errorf("a match: choices %v, want Japanese", choices)
	}
	if choices := suggest("no match", "alice", "zzz"); len(choices) != 0 {
		t.Errorf("no match: choices %v, want none", choices)
	}
	if choices := suggest("unlinked user", "stranger", ""); len(choices) != 1 ||
		choices[0].(map[string]any)["name"] != "Link your Tadoku account first with /link" {
		t.Errorf("unlinked user: choices %v, want the hint to link", choices)
	}

	logged := make(chan struct{})
	go func() {
		commands.Handle(context.Background(), shiori, d.session, []byte(slash("alice",
			`[{"name":"language","type":3,"value":"jpn"},{"name":"activity","type":3,"value":"1"},`+
				`{"name":"minutes","type":4,"value":3},{"name":"description","type":3,"value":"hang"}]`)))
		close(logged)
	}()
	select {
	case <-tadoku.hung:
	case <-time.After(5 * time.Second):
		t.Fatal("the slow /log never reached Tadoku")
	}
	d.take()
	if choices := suggest("lock held by a slow /log", "alice", "jap"); len(choices) != 1 {
		t.Errorf("lock held by a slow /log: choices %v, want Japanese from the cache", choices)
	}
	release()
	<-logged
}

// TestRefreshDuringAutocomplete checks that a refresh still finishes and is saved when the autocomplete's deadline
// passes during it. Tadoku has spent the old refresh token by then, so losing the new one would unlink the user.
func TestRefreshDuringAutocomplete(t *testing.T) {
	tadoku := fakeTadoku(t)
	tadoku.mu.Lock()
	tadoku.expiresIn = 1
	tadoku.mu.Unlock()
	shiori := newShiori(t, tadoku.URL)
	d := fakeDiscord(t)
	suggest := func() []call {
		t.Helper()
		commands.Handle(t.Context(), shiori, d.session, []byte(autocomplete("alice", "jap")))
		return d.take()
	}

	tadoku.mu.Lock()
	tadoku.tokenDelay = 3 * time.Second
	tadoku.mu.Unlock()
	suggest()
	tadoku.mu.Lock()
	tadoku.tokenDelay, tadoku.expiresIn = 0, 3600
	tadoku.mu.Unlock()
	calls := suggest()
	if len(calls) != 1 {
		t.Fatalf("after a slow refresh: calls %+v, want one autocomplete result", calls)
	}
	if choices, _ := calls[0].Body["data"].(map[string]any)["choices"].([]any); len(choices) != 1 ||
		choices[0].(map[string]any)["name"] != "Japanese" {
		t.Errorf("after a slow refresh: choices %v, want Japanese for a user still linked", choices)
	}
}

// TestSlowRefreshOnColdOptions opens the dialog and autocompletes before the options are cached, with an expired
// access token and a slow token endpoint, so listing the options waits on a refresh. It covers these failure modes:
//   - the refresh holding the answer past Discord's three seconds;
//   - the refresh cut off, so Tadoku spends the refresh token and the user ends up unlinked;
//   - the options from the late fetch thrown away, so the next try waits on Tadoku again;
//   - an autocomplete that gives up without logging why.
func TestSlowRefreshOnColdOptions(t *testing.T) {
	for _, entry := range []struct {
		name, payload, slow string
		answer              float64
	}{
		{"dialog", strings.Replace(slash("alice", "[]"), `,"options":[]`, "", 1), "Tadoku is slow to answer", 9},
		{"autocomplete", autocomplete("alice", "jap"), "choices:[]", 8},
	} {
		t.Run(entry.name, func(t *testing.T) {
			tadoku := fakeTadoku(t)
			tadoku.mu.Lock()
			tadoku.expiresIn = 1
			tadoku.mu.Unlock()
			shiori := newShiori(t, tadoku.URL)
			d := fakeDiscord(t)
			logs := captureLogs(t)
			run := func(name string) []call {
				t.Helper()
				start := time.Now()
				commands.Handle(t.Context(), shiori, d.session, []byte(entry.payload))
				if took := time.Since(start); took > 3*time.Second {
					t.Errorf("%s: answered after %v, past Discord's three seconds", name, took)
				}
				return d.take()
			}
			listed := func() int {
				tadoku.mu.Lock()
				defer tadoku.mu.Unlock()
				return tadoku.options
			}

			tadoku.mu.Lock()
			tadoku.tokenDelay = 3 * time.Second
			tadoku.mu.Unlock()
			calls := run("slow refresh")
			if len(calls) != 1 || !strings.Contains(fmt.Sprint(calls[0].Body), entry.slow) {
				t.Errorf("slow refresh: calls %+v, want the slow answer", calls)
			}
			if !strings.Contains(logs.String(), "options failed") ||
				!strings.Contains(logs.String(), "context deadline exceeded") {
				t.Errorf("slow refresh: logs %q, want the options failure and its cause", logs.String())
			}
			for deadline := time.Now().Add(10 * time.Second); listed() == 0 && time.Now().Before(deadline); {
				time.Sleep(50 * time.Millisecond)
			}
			tadoku.mu.Lock()
			tadoku.tokenDelay = 0
			tadoku.mu.Unlock()

			calls = run("after the refresh")
			if len(calls) != 1 || calls[0].Body["type"] != entry.answer ||
				!strings.Contains(fmt.Sprint(calls[0].Body), "Japanese") || listed() != 1 {
				t.Errorf("after the refresh: calls %+v and %d option lists, want the cached options", calls, listed())
			}
			commands.Handle(t.Context(), shiori, d.session, []byte(slash("alice", `[{"name":"language","type":3,`+
				`"value":"jpn"},{"name":"activity","type":3,"value":"1"},{"name":"minutes","type":4,"value":5}]`)))
			calls = d.take()
			if len(calls) != 2 || !strings.HasPrefix(fmt.Sprint(calls[1].Body["content"]), "[Logged") {
				t.Errorf("log with the rotated token: calls %+v, want it saved", calls)
			}
		})
	}
}

// TestDiscordFailureLogsNoToken checks that a failed Discord call is logged without its URL, whose path holds the
// interaction's token.
func TestDiscordFailureLogsNoToken(t *testing.T) {
	tadoku := fakeTadoku(t)
	shiori := newShiori(t, tadoku.URL)
	d := fakeDiscord(t)
	discordgo.EndpointAPI, discordgo.EndpointWebhooks = "http://127.0.0.1:1/api/", "http://127.0.0.1:1/api/webhooks/"
	logs := captureLogs(t)
	const token = "secret-interaction-token"
	for _, payload := range []string{
		slash("alice", `[{"name":"minutes","type":4,"value":5}]`),
		autocomplete("alice", "jap"),
		component("alice", "log:gone"),
	} {
		commands.Handle(t.Context(), shiori, d.session,
			[]byte(strings.Replace(payload, `"token":"t"`, `"token":"`+token+`"`, 1)))
	}
	if got := logs.String(); strings.Count(got, "failed") != 3 || strings.Contains(got, token) {
		t.Errorf("logs %q, want three failures without the interaction token", got)
	}
}

// autocomplete is an autocomplete interaction with the language option focused and typed.
func autocomplete(user, typed string) string {
	return `{"id":"i","application_id":"app","type":4,"token":"t","user":{"id":"` + user + `"},` +
		`"data":{"id":"c","name":"log","type":1,"options":[{"name":"language","type":3,"value":` + quote(typed) +
		`,"focused":true}]}}`
}

// captureLogs sends slog's output to the returned builder until the test ends. Read it only after every goroutine
// that logs has finished.
func captureLogs(t *testing.T) *strings.Builder {
	logs := &strings.Builder{}
	previous := slog.Default()
	slog.SetDefault(slog.New(slog.NewTextHandler(logs, nil)))
	t.Cleanup(func() { slog.SetDefault(previous) })
	return logs
}
