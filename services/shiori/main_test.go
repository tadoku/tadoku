package main

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"
	"unicode/utf8"

	"github.com/bwmarrin/discordgo"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"

	"github.com/tadoku/tadoku/services/shiori/bot"
)

// TestLog drives real interaction payloads through handle, with Discord's REST API and Tadoku replaced by local
// servers, and checks every reply, button and modal Discord would receive. It covers these failure modes:
//   - a log missing its language or activity, with no saved log to take them from;
//   - an unknown language or activity, typed as a name or code in any case;
//   - an amount without a unit, a unit without an amount, a unit that doesn't fit, neither amount nor minutes, and
//     minutes that aren't a whole number;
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
		var event discordgo.InteractionCreate
		if err := json.Unmarshal([]byte(payload), &event); err != nil {
			t.Fatalf("payload %s: %v", payload, err)
		}
		handle(ctx, shiori, d.session, event.Interaction)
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
		return modalValues(t, name, calls[0].Body["data"].(map[string]any))
	}

	wantModal := func(name string, got map[string]string, want map[string]string) {
		t.Helper()
		for field, value := range want {
			if got[field] != value {
				t.Errorf("%s: modal %s %q, want %q", name, field, got[field], value)
			}
		}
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
		slash("alice", `[{"name":"amount","type":10,"value":30},`+
			`{"name":"description","type":3,"value":"Shiori book"}]`),
		"Add a language and an activity.", "Fix")
	wantModal("Fix keeps what was typed", modal("fix", fix, "alice"),
		map[string]string{"language": "", "activity": "", "amount": "30", "minutes": "", "description": "Shiori book"})
	if again := run(component("mallory", fix)); len(again) != 1 || again[0].Body["type"] != 4.0 ||
		again[0].Body["data"].(map[string]any)["content"] != "This log is gone. Run /log again." ||
		again[0].Body["data"].(map[string]any)["flags"] != 64.0 {
		t.Errorf("someone else's Fix: calls %+v, want the gone reply, privately", again)
	}

	fix = expect("modal without a unit",
		submit("alice", map[string]string{"language": "japanese", "activity": "READING", "amount": "30",
			"description": "Shiori book"}),
		"Add a unit to the amount.", "Fix")
	wantModal("Fix names the resolved language and activity", modal("fix", fix, "alice"),
		map[string]string{"language": "Japanese", "activity": "Reading", "amount": "30", "description": "Shiori book"})

	again := expect("modal that saves",
		submit("alice", map[string]string{"language": "jpn", "activity": "1", "amount": "30 pages",
			"description": "Shiori book"}),
		"[Logged 30 Pages, Reading in Japanese](<"+tadoku.URL+"/logs/log-1>). Score: 30", "Log again")
	tadoku.want(t, "saved from the modal", `{"language_code":"jpn","activity_id":1,"amount":30,"unit_key":"pages",`+
		`"tags":[],"description":"Shiori book"}`)
	wantModal("Log again repeats the log", modal("log again", again, "alice"),
		map[string]string{"language": "Japanese", "activity": "Reading", "amount": "30 Pages", "minutes": "",
			"description": "Shiori book"})

	expect("/log with only an amount", slash("alice", `[{"name":"amount","type":10,"value":12}]`),
		"[Logged 12 Pages, Reading in Japanese](<"+tadoku.URL+"/logs/log-2>). Score: 12", "Log again")
	tadoku.want(t, "defaults from the last log", `{"language_code":"jpn","activity_id":1,"amount":12,`+
		`"unit_key":"pages","tags":[]}`)
	expect("/log with only minutes", slash("alice", `[{"name":"minutes","type":4,"value":20}]`),
		"[Logged 20 min, Reading in Japanese](<"+tadoku.URL+"/logs/log-3>). Score: 4", "Log again")
	tadoku.want(t, "minutes take no default unit", `{"language_code":"jpn","activity_id":1,"duration_seconds":1200,`+
		`"tags":[]}`)
	expect("/log with only an amount after a timed log", slash("alice", `[{"name":"amount","type":10,"value":8}]`),
		"[Logged 8 Pages, Reading in Japanese](<"+tadoku.URL+"/logs/log-4>). Score: 8", "Log again")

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
		{"minutes that aren't a number", submit("alice", map[string]string{"minutes": "half an hour"}),
			"Minutes must be a whole number from 1 to 35791394."},
		{"minutes past Tadoku's limit", submit("alice", map[string]string{"minutes": "35791395"}),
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

	expect("log in a language-specific unit", slash("alice", `[{"name":"amount","type":10,"value":5},`+
		`{"name":"unit","type":3,"value":"characters"}]`),
		"[Logged 5 Characters, Reading in Japanese](<"+tadoku.URL+"/logs/log-5>). Score: 5", "Log again")
	expect("last unit that doesn't fit the new language", slash("alice", `[{"name":"language","type":3,"value":"kor"},`+
		`{"name":"amount","type":10,"value":5}]`), "Add a unit to the amount.", "Fix")

	if calls := run(strings.Replace(submit("alice", map[string]string{"amount": "1"}), `"custom_id":"log"`,
		`"custom_id":"other"`, 1)); len(calls) != 0 {
		t.Errorf("another modal's submission: calls %+v, want none", calls)
	}

	old := expect("button to age", slash("alice", `[{"name":"minutes","type":4,"value":5}]`),
		"[Logged 5 min, Reading in Japanese](<"+tadoku.URL+"/logs/log-6>). Score: 1", "Log again")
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
}

// buttonID returns the custom ID of the reply's one button, labelled label, or checks that it has none.
func buttonID(t *testing.T, name string, reply map[string]any, label string) string {
	t.Helper()
	rows, _ := reply["components"].([]any)
	if label == "" {
		if len(rows) != 0 {
			t.Errorf("%s: components %v, want none", name, rows)
		}
		return ""
	}
	if len(rows) != 1 {
		t.Fatalf("%s: components %v, want one row with a %s button", name, rows, label)
	}
	buttons := rows[0].(map[string]any)["components"].([]any)
	button := buttons[0].(map[string]any)
	id, _ := button["custom_id"].(string)
	if len(buttons) != 1 || button["type"] != 2.0 || button["label"] != label || id == "" || len(id) > 100 {
		t.Fatalf("%s: buttons %v, want one %s button with a custom ID of at most 100 characters", name, buttons, label)
	}
	return id
}

// modalValues checks a modal against Discord's limits and returns its text inputs' values by custom ID.
func modalValues(t *testing.T, name string, data map[string]any) map[string]string {
	t.Helper()
	title, _ := data["title"].(string)
	id, _ := data["custom_id"].(string)
	rows, _ := data["components"].([]any)
	if title == "" || len(title) > 45 || id == "" || len(id) > 100 || len(rows) == 0 || len(rows) > 5 {
		t.Fatalf("%s: modal %v breaks Discord's limits", name, data)
	}
	values := map[string]string{}
	for _, row := range rows {
		inputs := row.(map[string]any)["components"].([]any)
		input := inputs[0].(map[string]any)
		label, _ := input["label"].(string)
		if len(inputs) != 1 || input["type"] != 4.0 || label == "" || len(label) > 45 {
			t.Fatalf("%s: modal row %v, want one labelled text input", name, row)
		}
		value, _ := input["value"].(string)
		limit, _ := input["max_length"].(float64)
		if utf8.RuneCountInString(value) > int(limit) || input["required"] != false {
			t.Fatalf("%s: modal input %v, want an optional input whose value fits its max_length", name, input)
		}
		values[input["custom_id"].(string)] = value
	}
	return values
}

func slash(user, options string) string {
	return `{"id":"i","application_id":"app","type":2,"token":"t","member":{"user":{"id":"` + user + `"}},` +
		`"data":{"id":"c","name":"log","type":1,"options":` + options + `}}`
}

func component(user, customID string) string {
	return `{"id":"i","application_id":"app","type":3,"token":"t","user":{"id":"` + user + `"},` +
		`"data":{"custom_id":` + quote(customID) + `,"component_type":2}}`
}

func submit(user string, values map[string]string) string {
	var rows []string
	for _, field := range []string{"language", "activity", "amount", "minutes", "description"} {
		rows = append(rows, `{"type":1,"components":[{"type":4,"custom_id":"`+field+`","value":`+
			quote(values[field])+`}]}`)
	}
	return `{"id":"i","application_id":"app","type":5,"token":"t","user":{"id":"` + user + `"},` +
		`"data":{"custom_id":"log","components":[` + strings.Join(rows, ",") + `]}}`
}

func quote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}

type call struct {
	Method, Path string
	Body         map[string]any
}

type discord struct {
	session *discordgo.Session
	mu      sync.Mutex
	calls   []call
}

func (d *discord) take() []call {
	d.mu.Lock()
	defer d.mu.Unlock()
	calls := d.calls
	d.calls = nil
	return calls
}

// fakeDiscord points discordgo's REST endpoints at a server that records each request.
func fakeDiscord(t *testing.T) *discord {
	d := &discord{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
		d.mu.Lock()
		d.calls = append(d.calls, call{r.Method, r.URL.Path, body})
		d.mu.Unlock()
		if r.Method == "PATCH" {
			_, _ = io.WriteString(w, `{"id":"m"}`)
			return
		}
		w.WriteHeader(http.StatusNoContent)
	}))
	t.Cleanup(server.Close)
	api, webhooks := discordgo.EndpointAPI, discordgo.EndpointWebhooks
	discordgo.EndpointAPI, discordgo.EndpointWebhooks = server.URL+"/api/", server.URL+"/api/webhooks/"
	t.Cleanup(func() { discordgo.EndpointAPI, discordgo.EndpointWebhooks = api, webhooks })
	session, err := discordgo.New("Bot test")
	if err != nil {
		t.Fatal(err)
	}
	d.session = session
	return d
}

type tadoku struct {
	*httptest.Server
	mu   sync.Mutex
	logs []string
}

// want checks the body of the last log Tadoku was asked to save.
func (f *tadoku) want(t *testing.T, name, body string) {
	t.Helper()
	f.mu.Lock()
	defer f.mu.Unlock()
	if len(f.logs) == 0 || strings.TrimSpace(f.logs[len(f.logs)-1]) != body {
		t.Errorf("%s: Tadoku received %q, want %s", name, f.logs, body)
	}
}

// fakeTadoku serves the device grant, /me, the log options and log creation. It answers a log described "refuse"
// with 400, "forbid" with 403 and "busy" with 429.
func fakeTadoku(t *testing.T) *tadoku {
	f := &tadoku{}
	mux := http.NewServeMux()
	f.Server = httptest.NewServer(mux)
	t.Cleanup(f.Close)
	write := func(w http.ResponseWriter, status int, body string) {
		w.Header().Set("Content-Type", "application/json")
		w.WriteHeader(status)
		_, _ = io.WriteString(w, body)
	}
	mux.HandleFunc("GET /.well-known/oauth-authorization-server", func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, `{"issuer":"`+f.URL+`","token_endpoint":"`+f.URL+`/token",`+
			`"device_authorization_endpoint":"`+f.URL+`/device","revocation_endpoint":"`+f.URL+`/revoke"}`)
	})
	mux.HandleFunc("POST /device", func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, `{"device_code":"d","user_code":"U","verification_uri":"`+f.URL+`/verify",`+
			`"expires_in":60,"interval":1}`)
	})
	mux.HandleFunc("POST /token", func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, `{"access_token":"a","refresh_token":"r","token_type":"Bearer","expires_in":3600}`)
	})
	mux.HandleFunc("GET /api/v1/me", func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, `{"id":"u","display_name":"Alice"}`)
	})

	mux.HandleFunc("GET /api/v1/logs/options", func(w http.ResponseWriter, r *http.Request) {
		write(w, 200, `{"languages":[{"code":"jpn","name":"Japanese"},{"code":"kor","name":"Korean"}],`+
			`"activities":[{"id":1,"name":"Reading","input_type":"amount_primary"},`+
			`{"id":2,"name":"Listening","input_type":"time_primary"}],`+
			`"units":[{"key":"pages","activity_id":1,"name":"Pages","language_code":null},`+
			`{"key":"characters","activity_id":1,"name":"Characters","language_code":"jpn"}]}`)
	})

	mux.HandleFunc("POST /api/v1/logs", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var entry bot.LogInput
		_ = json.Unmarshal(body, &entry)
		if status, ok := map[string]int{"refuse": 400, "forbid": 403, "busy": 429}[entry.Description]; ok {
			w.WriteHeader(status)
			return
		}
		f.mu.Lock()
		f.logs = append(f.logs, string(body))
		id := len(f.logs)
		f.mu.Unlock()
		languages := map[string]string{"jpn": "Japanese", "kor": "Korean"}
		activities := map[int]string{1: "Reading", 2: "Listening"}
		saved := map[string]any{
			"id":               "log-" + strconv.Itoa(id),
			"language":         map[string]string{"code": entry.LanguageCode, "name": languages[entry.LanguageCode]},
			"activity":         map[string]any{"id": entry.ActivityID, "name": activities[entry.ActivityID]},
			"duration_seconds": entry.DurationSeconds,
			"score":            entry.Amount + float64(entry.DurationSeconds)/300,
		}
		if entry.UnitKey != "" {
			saved["amount"] = entry.Amount
			saved["unit"] = map[string]string{"key": entry.UnitKey, "name": strings.ToUpper(entry.UnitKey[:1]) +
				entry.UnitKey[1:]}
		}
		out, _ := json.Marshal(saved)
		write(w, 201, string(out))
	})
	return f
}

// newShiori opens Shiori's store in a new database and links alice to the fake Tadoku.
func newShiori(t *testing.T, issuer string) *bot.Bot {
	t.Helper()
	address, err := url.Parse(os.Getenv("TADOKU_TEST_POSTGRES_URL"))
	if err != nil || address.Host == "" {
		t.Fatal("TADOKU_TEST_POSTGRES_URL must name a disposable PostgreSQL; run tools/test-services.sh up")
	}
	admin, err := pgx.Connect(t.Context(), address.String())
	if err != nil {
		t.Fatal(err)
	}
	name := "shiori_" + strings.ToLower(rand.Text())
	if _, err := admin.Exec(t.Context(), "create database "+name); err != nil {
		t.Fatal(err)
	}
	address.Path = "/" + name
	pool, err := pgxpool.New(t.Context(), address.String())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		pool.Close()
		_, _ = admin.Exec(context.Background(), "drop database "+name+" with (force)")
		_ = admin.Close(context.Background())
	})

	key := make([]byte, 32)
	rand.Read(key)
	store, err := bot.OpenStore(t.Context(), pool, key)
	if err != nil {
		t.Fatal(err)
	}
	shiori, err := bot.New(t.Context(), bot.Config{Issuer: issuer, API: issuer + "/api/v1"}, store)
	if err != nil {
		t.Fatal(err)
	}

	started, err := shiori.StartLink(t.Context(), "alice")
	if err != nil {
		t.Fatal(err)
	}
	if _, err := shiori.FinishLink(t.Context(), "alice", started); err != nil {
		t.Fatal(err)
	}
	return shiori
}
