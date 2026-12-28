package main

import (
	"encoding/json"
	"strings"
	"sync"
	"testing"
	"time"
)

// TestLog drives real interaction payloads through handle, with Discord's REST API and Tadoku replaced by local
// servers, and checks every reply, button and modal Discord would receive. It covers these failure modes:
//   - a log missing its language or activity, with no saved log to take them from;
//   - an unknown language or activity, typed as a name or code in any case;
//   - an amount without a unit, a unit without an amount, a unit that doesn't fit, neither amount nor minutes, and
//     minutes that aren't a whole number;
//   - scores with extra digits, or amounts in scientific notation in the reply, Fix or Log again;
//   - Tadoku refusing the log;
//   - a Fix or Log again button that loses what the user typed, or a modal past Discord's limits;
//   - a later /log that doesn't reuse the last saved log's language, activity and unit;
//   - a stale or someone else's button;
//   - a command definition with a required option after an optional one.
func TestLog(t *testing.T) {
	tadoku := fakeTadoku(t)
	shiori := newShiori(t, tadoku.URL)
	d := fakeDiscord(t)
	ctx := t.Context()

	run := func(payload string) []call {
		t.Helper()
		handle(ctx, shiori, d.session, []byte(payload))
		return d.take()
	}
	reply := func(payload string) map[string]any {
		t.Helper()
		calls := run(payload)
		if len(calls) != 2 || calls[0].Body["type"] != 5.0 || calls[0].Body["data"].(map[string]any)["flags"] != 64.0 ||
			calls[1].Method != "PATCH" || !strings.HasSuffix(calls[1].Path, "/messages/@original") {
			t.Fatalf("%s: calls %+v, want a deferred ephemeral reply and its edit", payload, calls)
		}
		return calls[1].Body
	}
	expect := func(name, payload, content, button string) string {
		t.Helper()
		body := reply(payload)
		if body["content"] != content {
			t.Errorf("%s: reply %q, want %q", name, body["content"], content)
		}
		return buttonID(t, name, body, button)
	}

	modal := func(name, customID, user string) map[string]string {
		t.Helper()
		calls := run(component(user, customID))
		if len(calls) != 1 || calls[0].Body["type"] != 9.0 {
			t.Fatalf("%s: calls %+v, want a modal", name, calls)
		}
		return dialogValues(t, name, calls[0].Body["data"].(map[string]any))
	}

	for _, command := range commands {
		for _, option := range command.Options {
			if option.Required {
				t.Errorf("/%s: option %s is required", command.Name, option.Name)
			}
		}
	}

	expect("not linked", slash("stranger", `[{"name":"amount","type":10,"value":30}]`),
		"Link your Tadoku account first with /link.", "")

	fix := expect("first log without language or activity",
		slash("alice", `[{"name":"amount","type":10,"value":1500000},`+
			`{"name":"description","type":3,"value":"Shiori book"}]`),
		"Add a language and an activity.", "Fix")
	wantValues(t, "Fix keeps what was typed", modal("fix", fix, "alice"),
		map[string]string{"language": "", "activity": "", "amount": "1500000", "unit": "",
			"description": "Shiori book"})
	if again := run(component("mallory", fix)); len(again) != 1 || again[0].Body["type"] != 4.0 ||
		again[0].Body["data"].(map[string]any)["content"] != "This log is gone. Run /log again." ||
		again[0].Body["data"].(map[string]any)["flags"] != 64.0 {
		t.Errorf("someone else's Fix: calls %+v, want the gone reply, privately", again)
	}

	fix = expect("modal without a unit",
		submit("alice", map[string]string{"language": "jpn", "activity": "1", "amount": "30",
			"description": "Shiori book"}),
		"Add a unit to the amount.", "Fix")
	wantValues(t, "Fix selects the language and activity", modal("fix", fix, "alice"),
		map[string]string{"language": "jpn", "activity": "1", "amount": "30", "unit": "", "description": "Shiori book"})

	again := expect("modal that saves",
		submit("alice", map[string]string{"language": "jpn", "activity": "1", "amount": "30", "unit": "pages",
			"description": "Shiori book"}),
		"[Logged 30 Pages, Reading in Japanese](<"+tadoku.URL+"/logs/log-1>). Score: 30.0", "Log again")
	tadoku.want(t, "saved from the modal", `{"language_code":"jpn","activity_id":1,"amount":30,"unit_key":"pages",`+
		`"tags":[],"description":"Shiori book"}`)
	wantValues(t, "Log again repeats the log", modal("log again", again, "alice"),
		map[string]string{"language": "jpn", "activity": "1", "amount": "30", "unit": "pages",
			"description": "Shiori book"})

	expect("/log with only an amount", slash("alice", `[{"name":"amount","type":10,"value":12}]`),
		"[Logged 12 Pages, Reading in Japanese](<"+tadoku.URL+"/logs/log-2>). Score: 12.0", "Log again")
	tadoku.want(t, "defaults from the last log", `{"language_code":"jpn","activity_id":1,"amount":12,`+
		`"unit_key":"pages","tags":[]}`)
	expect("/log with only minutes", slash("alice", `[{"name":"minutes","type":4,"value":20}]`),
		"[Logged 20 min, Reading in Japanese](<"+tadoku.URL+"/logs/log-3>). Score: 4.0", "Log again")
	tadoku.want(t, "minutes take no default unit", `{"language_code":"jpn","activity_id":1,"duration_seconds":1200,`+
		`"tags":[]}`)
	expect("/log with only an amount after a timed log", slash("alice", `[{"name":"amount","type":10,"value":8}]`),
		"[Logged 8 Pages, Reading in Japanese](<"+tadoku.URL+"/logs/log-4>). Score: 8.0", "Log again")

	for _, failure := range []struct{ name, payload, content string }{
		{"unknown language", slash("alice", `[{"name":"language","type":3,"value":"Klingon"},`+
			`{"name":"amount","type":10,"value":3}]`), `Tadoku has no language "Klingon".`},
		{"unknown activity", slash("alice", `[{"name":"activity","type":3,"value":"Juggling"},`+
			`{"name":"amount","type":10,"value":3}]`), `Tadoku has no activity "Juggling".`},
		{"unit without an amount", slash("alice", `[{"name":"unit","type":3,"value":"pages"}]`),
			"Add an amount for the unit."},
		{"unit that doesn't fit the activity", slash("alice", `[{"name":"activity","type":3,"value":"2"},`+
			`{"name":"amount","type":10,"value":5},{"name":"unit","type":3,"value":"pages"}]`),
			`"pages" isn't a unit for Listening in Japanese.`},
		{"unit that doesn't fit the language", slash("alice", `[{"name":"language","type":3,"value":"kor"},`+
			`{"name":"amount","type":10,"value":5},{"name":"unit","type":3,"value":"characters"}]`),
			`"characters" isn't a unit for Reading in Korean.`},
		{"neither amount nor minutes", slash("alice", `[{"name":"language","type":3,"value":"jpn"}]`),
			"Add an amount with a unit, or minutes."},
		{"minutes that aren't a number", submit("alice",
			map[string]string{"amount": "half an hour", "unit": "minutes"}),
			"Minutes must be a whole number from 1 to 35791394."},
		{"minutes past Tadoku's limit", submit("alice", map[string]string{"amount": "35791395", "unit": "minutes"}),
			"Minutes must be a whole number from 1 to 35791394."},
		{"Tadoku refuses", slash("alice", `[{"name":"amount","type":10,"value":3},`+
			`{"name":"description","type":3,"value":"refuse"}]`),
			"Tadoku didn't save the log. Check the amount, unit and time."},
		{"Tadoku refuses the token's scope", slash("alice", `[{"name":"amount","type":10,"value":3},`+
			`{"name":"description","type":3,"value":"forbid"}]`),
			"Shiori can't add logs to your Tadoku account. Run /link again."},
		{"Tadoku is rate limiting", slash("alice", `[{"name":"amount","type":10,"value":3},`+
			`{"name":"description","type":3,"value":"busy"}]`),
			"Tadoku didn't save the log. Try again in a moment."},
	} {
		expect(failure.name, failure.payload, failure.content, "Fix")
	}

	long := strings.Repeat("x", 100)
	fix = expect("unit longer than the modal allows", slash("alice", `[{"name":"amount","type":10,"value":3},`+
		`{"name":"unit","type":3,"value":"`+long+`"}]`), `"`+long+`" isn't a unit for Reading in Japanese.`, "Fix")
	modal("Fix with a long unit", fix, "alice")

	fix = expect("rejected amount too long in decimal", submit("alice", map[string]string{
		"amount": "1e100", "unit": "pages", "description": "refuse",
	}), "Tadoku didn't save the log. Check the amount, unit and time.", "Fix")
	wantValues(t, "Fix keeps all digits", modal("fix", fix, "alice"),
		map[string]string{"amount": "1e+100", "unit": "pages"})

	again = expect("log in a language-specific unit", slash("alice", `[{"name":"amount","type":10,"value":1500000},`+
		`{"name":"unit","type":3,"value":"characters"}]`),
		"[Logged 1500000 Characters, Reading in Japanese](<"+tadoku.URL+"/logs/log-5>). Score: 3750.0", "Log again")
	wantValues(t, "Log again keeps the full amount", modal("log again", again, "alice"),
		map[string]string{"amount": "1500000", "unit": "characters"})
	expect("last unit that doesn't fit the new language", slash("alice", `[{"name":"language","type":3,"value":"kor"},`+
		`{"name":"amount","type":10,"value":5}]`), "Add a unit to the amount.", "Fix")

	if calls := run(submitAs("alice", "other", map[string]string{"amount": "1"})); len(calls) != 0 {
		t.Errorf("another modal's submission: calls %+v, want none", calls)
	}

	old := expect("button to age", slash("alice", `[{"name":"minutes","type":4,"value":5}]`),
		"[Logged 5 min, Reading in Japanese](<"+tadoku.URL+"/logs/log-6>). Score: 1.0", "Log again")
	value, _ := drafts.Load(strings.TrimPrefix(old, "log:"))
	aged := value.(pending)
	aged.at = aged.at.Add(-25 * time.Hour)
	drafts.Store(strings.TrimPrefix(old, "log:"), aged)
	for _, id := range []string{"log:gone", old} {
		if calls := run(component("alice", id)); len(calls) != 1 || calls[0].Body["type"] != 4.0 ||
			calls[0].Body["data"].(map[string]any)["content"] != "This log is gone. Run /log again." {
			t.Errorf("stale button %s: calls %+v, want the gone reply", id, calls)
		}
	}

	expect("round only the score", slash("alice", `[{"name":"amount","type":10,"value":4160.125}]`),
		"[Logged 4160.125 Characters, Reading in Japanese](<"+tadoku.URL+"/logs/log-7>). Score: 10.4", "Log again")
	expect("round a half up", slash("alice", `[{"name":"amount","type":10,"value":4100}]`),
		"[Logged 4100 Characters, Reading in Japanese](<"+tadoku.URL+"/logs/log-8>). Score: 10.3", "Log again")
	expect("writing pages", slash("alice", `[{"name":"activity","type":3,"value":"Writing"},`+
		`{"name":"amount","type":10,"value":2},{"name":"unit","type":3,"value":"pages"}]`),
		"[Logged 2 Pages, Writing in Japanese](<"+tadoku.URL+"/logs/log-9>). Score: 20.0", "Log again")
	expect("listening minutes", slash("alice", `[{"name":"activity","type":3,"value":"Listening"},`+
		`{"name":"minutes","type":4,"value":5}]`),
		"[Logged 5 min, Listening in Japanese](<"+tadoku.URL+"/logs/log-10>). Score: 2.0", "Log again")

	unit := strings.Repeat("x", 60)
	fix = expect("tiny amount and unknown unit", slash("alice", `[{"name":"activity","type":3,"value":"Reading"},`+
		`{"name":"amount","type":10,"value":1e-40},`+
		`{"name":"unit","type":3,"value":"`+unit+`"}]`), `"`+unit+`" isn't a unit for Reading in Japanese.`, "Fix")
	wantValues(t, "Fix keeps the whole unknown unit", modal("fix", fix, "alice"),
		map[string]string{"amount": "1e-40 " + unit})
	const large = "100000000000000000000000"
	expect("large score", slash("alice", `[{"name":"activity","type":3,"value":"Reading"},`+
		`{"name":"amount","type":10,"value":1e23},{"name":"unit","type":3,"value":"pages"}]`),
		"[Logged "+large+" Pages, Reading in Japanese](<"+tadoku.URL+"/logs/log-11>). Score: "+large+".0",
		"Log again")
	expect("one page", slash("alice", `[{"name":"amount","type":10,"value":1}]`),
		"[Logged 1 Page, Reading in Japanese](<"+tadoku.URL+"/logs/log-12>). Score: 1.0", "Log again")
	expect("single-precision score just under a half", slash("alice", `[{"name":"amount","type":10,"value":20},`+
		`{"name":"unit","type":3,"value":"characters"}]`),
		"[Logged 20 Characters, Reading in Japanese](<"+tadoku.URL+"/logs/log-13>). Score: 0.0", "Log again")
	expect("amount rounded to single precision", slash("alice", `[{"name":"amount","type":10,"value":16777217},`+
		`{"name":"unit","type":3,"value":"pages"}]`),
		"[Logged 16777216 Pages, Reading in Japanese](<"+tadoku.URL+"/logs/log-14>). Score: 16777216.0", "Log again")
}

// TestDialog checks the log dialog that /log without options, Fix and Log again open. It covers these failure modes:
//   - an unlinked user, or Tadoku too slow to list the options, getting no answer within Discord's three seconds;
//   - a dialog past Discord's limits, such as more than 25 languages, or with fields Discord refuses in a modal, or
//     with fewer languages than it can show;
//   - a submission with Label components, as Discord sends it, that never reaches the log;
//   - a dialog that doesn't select the last log's language, activity and unit, selects a unit that doesn't fit the
//     activity, or loses minutes it can't show;
//   - a language outside the 25 shown that can't be selected again;
//   - fetching the options, which are the same for everyone, on every dialog and log.
func TestDialog(t *testing.T) {
	tadoku := fakeTadoku(t)
	shiori := newShiori(t, tadoku.URL)
	d := fakeDiscord(t)
	run := func(payload string) []call {
		t.Helper()
		handle(t.Context(), shiori, d.session, []byte(payload))
		return d.take()
	}
	answer := func(name, payload string, kind float64) map[string]any {
		t.Helper()
		start := time.Now()
		calls := run(payload)
		if took := time.Since(start); took > 3*time.Second {
			t.Errorf("%s: answered after %v, past Discord's three seconds", name, took)
		}
		if len(calls) != 1 || calls[0].Body["type"] != kind {
			t.Fatalf("%s: calls %+v, want one answer of type %v", name, calls, kind)
		}
		return calls[0].Body["data"].(map[string]any)
	}
	message := func(name, payload, content string) {
		t.Helper()
		if data := answer(name, payload, 4); data["content"] != content || data["flags"] != 64.0 {
			t.Errorf("%s: answer %v, want %q, privately", name, data, content)
		}
	}
	dialog := func(name, payload, title, customID string) map[string]string {
		t.Helper()
		data := answer(name, payload, 9)
		if data["title"] != title || data["custom_id"] != customID {
			t.Errorf("%s: dialog %q (%v), want %q (%s)", name, data["title"], data["custom_id"], title, customID)
		}
		values := dialogValues(t, name, data)
		raw, _ := json.Marshal(data)
		values["json"] = string(raw)
		return values
	}
	saved := func(name, payload, content string) string {
		t.Helper()
		calls := run(payload)
		if len(calls) != 2 || calls[0].Body["type"] != 5.0 || calls[1].Body["content"] != content {
			t.Fatalf("%s: calls %+v, want a deferred reply %q", name, calls, content)
		}
		return buttonID(t, name, calls[1].Body, "Log again")
	}
	bare := func(user string) string { return strings.Replace(slash(user, "[]"), `,"options":[]`, "", 1) }

	message("unlinked user", bare("stranger"), "Link your Tadoku account first with /link.")

	gate := make(chan struct{})
	open := sync.OnceFunc(func() { close(gate) })
	t.Cleanup(open)
	tadoku.mu.Lock()
	tadoku.gate = gate
	tadoku.mu.Unlock()
	message("Tadoku slow to answer", bare("alice"), "Tadoku is slow to answer. Try /log again in a moment.")
	open()

	first := dialog("first dialog", bare("alice"), "Add a log", "log")
	wantValues(t, "first dialog", first, map[string]string{"language": "", "activity": "", "amount": "", "unit": "",
		"description": "", "options:activity": "1,2,3"})
	if languages := strings.Split(first["options:language"], ","); len(languages) != 25 ||
		strings.Join(languages[:7], ",") != "jpn,cmn,fra,kor,spa,swe,fas" || languages[24] != "aaa" {
		t.Errorf("first dialog: languages %v, want the 24 popular ones Tadoku has, most popular first, then aaa",
			languages)
	}
	for _, text := range []string{"/log language:", `"label":"Page (Reading, Writing)"`,
		`"label":"Character (Reading)"`, `"label":"Minutes"`} {
		if !strings.Contains(first["json"], text) {
			t.Errorf("first dialog: %s lacks %s", first["json"], text)
		}
	}

	saved("dialog submission", submit("alice", map[string]string{"language": "jpn", "activity": "1",
		"amount": "30", "unit": "pages", "description": "Shiori book"}),
		"[Logged 30 Pages, Reading in Japanese](<"+tadoku.URL+"/logs/log-1>). Score: 30.0")

	next := dialog("dialog after a log", bare("alice"), "Add a log", "log")
	wantValues(t, "dialog after a log", next, map[string]string{"language": "jpn", "activity": "1", "unit": "pages",
		"amount": "", "description": ""})
	if !strings.HasPrefix(next["options:unit"], "pages,characters,minutes") ||
		!strings.HasPrefix(next["options:language"], "jpn,cmn,") {
		t.Errorf("dialog after a log: units %s and languages %s, want the selected ones first",
			next["options:unit"], next["options:language"])
	}
	calls := run(slash("alice", `[{"name":"activity","type":3,"value":"2"}]`))
	if len(calls) != 2 || calls[1].Body["content"] != "Add an amount with a unit, or minutes." {
		t.Fatalf("another activity: calls %+v, want the missing amount named", calls)
	}
	wantValues(t, "Fix for another activity", dialog("Fix for another activity", component("alice",
		buttonID(t, "another activity", calls[1].Body, "Fix")), "Add a log", "log"),
		map[string]string{"language": "jpn", "activity": "2", "unit": ""})

	saved("timed submission", submit("alice", map[string]string{"language": "jpn", "activity": "1", "amount": "20",
		"unit": "minutes"}), "[Logged 20 min, Reading in Japanese](<"+tadoku.URL+"/logs/log-2>). Score: 4.0")

	calls = run(slash("alice", `[{"name":"amount","type":10,"value":5},{"name":"unit","type":3,"value":"sentences"},`+
		`{"name":"minutes","type":4,"value":10}]`))
	if len(calls) != 2 || calls[1].Body["content"] != `"sentences" isn't a unit for Reading in Japanese.` {
		t.Fatalf("amount and minutes: calls %+v, want the unit named", calls)
	}
	both := dialog("Fix with amount and minutes", component("alice", buttonID(t, "amount and minutes",
		calls[1].Body, "Fix")), "Add a log · 10 min", "log:10")
	wantValues(t, "Fix with amount and minutes", both, map[string]string{"amount": "5 sentences", "unit": ""})
	saved("submission with the minutes", submitAs("alice", "log:10", map[string]string{"language": "jpn",
		"activity": "1", "amount": "5", "unit": "pages"}),
		"[Logged 5 Pages, 10 min, Reading in Japanese](<"+tadoku.URL+"/logs/log-3>). Score: 5.0")
	tadoku.want(t, "submission with the minutes", `{"language_code":"jpn","activity_id":1,"amount":5,`+
		`"unit_key":"pages","duration_seconds":600,"tags":[]}`)

	saved("language outside the 25", slash("alice", `[{"name":"language","type":3,"value":"eee"},`+
		`{"name":"minutes","type":4,"value":5}]`),
		"[Logged 5 min, Reading in EEE](<"+tadoku.URL+"/logs/log-4>). Score: 1.0")
	rare := dialog("dialog after a rare language", bare("alice"), "Add a log", "log")
	if languages := strings.Split(rare["options:language"], ","); len(languages) != 25 || languages[0] != "eee" ||
		rare["language"] != "eee" {
		t.Errorf("dialog after a rare language: languages %v selecting %q, want eee first and selected",
			languages, rare["language"])
	}

	tadoku.mu.Lock()
	defer tadoku.mu.Unlock()
	if tadoku.options != 1 {
		t.Errorf("Tadoku listed the options %d times, want once: the slow read fills the cache for every later use",
			tadoku.options)
	}
}

// wantValues checks the given fields of a dialog's values.
func wantValues(t *testing.T, name string, got map[string]string, want map[string]string) {
	t.Helper()
	for field, value := range want {
		if got[field] != value {
			t.Errorf("%s: %s %q, want %q", name, field, got[field], value)
		}
	}
}
