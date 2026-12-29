package commands_test

import (
	"strings"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/shiori/commands"
)

// TestLinkAfterLostTokenAnswer drives /link through Handle when Tadoku redeems the device code and the connection
// drops before its answer arrives. It covers these failure modes:
//   - a poll that goes on after Tadoku refuses the redeemed code, or an answer that doesn't say to run /link again;
//   - a connection saved without the tokens;
//   - a later /link that doesn't connect the user.
func TestLinkAfterLostTokenAnswer(t *testing.T) {
	tadoku := fakeTadoku(t)
	shiori := newShiori(t, tadoku.URL)
	d := fakeDiscord(t)

	link := func(name, want string) {
		t.Helper()
		commands.Handle(t.Context(), shiori, d.session, []byte(`{"id":"i","application_id":"app","type":2,"token":"t",`+
			`"member":{"user":{"id":"bob"}},"data":{"id":"c","name":"link","type":1}}`))
		var edits []any
		for deadline := time.Now().Add(15 * time.Second); len(edits) < 2 && time.Now().Before(deadline); {
			time.Sleep(50 * time.Millisecond)
			for _, call := range d.take() {
				if call.Method == "PATCH" {
					edits = append(edits, call.Body["content"])
				}
			}
		}
		if len(edits) != 2 || edits[1] != want {
			t.Fatalf("%s: edits %v, want the code and then %q", name, edits, want)
		}
	}
	log := func(name, want string) {
		t.Helper()
		payload := slash("bob", `[{"name":"language","type":3,"value":"jpn"},`+
			`{"name":"activity","type":3,"value":"Reading"},{"name":"minutes","type":4,"value":5}]`)
		commands.Handle(t.Context(), shiori, d.session, []byte(payload))
		calls := d.take()
		if len(calls) != 2 || calls[1].Body["content"] != want {
			t.Fatalf("%s: calls %+v, want %q", name, calls, want)
		}
	}

	tadoku.mu.Lock()
	tadoku.loseToken = true
	tadoku.mu.Unlock()
	link("lost answer", "Linking didn't finish. Run /link to try again.")
	log("log after the lost answer", "Link your Tadoku account first with /link.")
	link("next /link", "Linked to Alice on Tadoku.")
	log("log after the next /link", "[Logged 5 min, Reading in Japanese](<"+tadoku.URL+"/logs/log-1>). Score: 1.0")
}

// TestLinkSurvivesBusyMe drives /link through Handle against a Tadoku that hands over the tokens and then answers
// one request for the user's name with 503. The link must not be dropped.
func TestLinkSurvivesBusyMe(t *testing.T) {
	tadoku := fakeTadoku(t)
	shiori := newShiori(t, tadoku.URL)
	d := fakeDiscord(t)
	tadoku.mu.Lock()
	tadoku.meBusy = 1
	tadoku.mu.Unlock()

	commands.Handle(t.Context(), shiori, d.session, []byte(`{"id":"i","application_id":"app","type":2,"token":"t",`+
		`"member":{"user":{"id":"bob"}},"data":{"id":"c","name":"link","type":1}}`))
	var answer string
	for deadline := time.Now().Add(30 * time.Second); answer == "" || strings.HasPrefix(answer, "Open "); {
		if time.Now().After(deadline) {
			t.Fatalf("/link still says %q", answer)
		}
		time.Sleep(50 * time.Millisecond)
		for _, call := range d.take() {
			if content, ok := call.Body["content"].(string); ok {
				answer = content
			}
		}
	}
	if answer != "Linked to Alice on Tadoku." {
		t.Fatalf("/link ended with %q, want the link", answer)
	}
}
