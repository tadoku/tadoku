package commands_test

import (
	"context"
	"crypto/rand"
	"encoding/json"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"net/url"
	"os"
	"slices"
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

type call struct {
	Method, Path string
	Body         map[string]any
}

type discord struct {
	session    *discordgo.Session
	mu         sync.Mutex
	calls      []call
	registered string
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
	d := &discord{registered: "[]"}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		if r.Method == "PUT" {
			raw, err := io.ReadAll(r.Body)
			if err != nil {
				t.Error(err)
			}
			d.mu.Lock()
			d.registered = string(raw)
			d.mu.Unlock()
		} else {
			_ = json.NewDecoder(r.Body).Decode(&body)
		}
		d.mu.Lock()
		d.calls = append(d.calls, call{r.Method, r.URL.Path, body})
		d.mu.Unlock()
		switch r.Method {
		case "PATCH":
			_, _ = io.WriteString(w, `{"id":"m"}`)
		case "GET":
			d.mu.Lock()
			_, _ = io.WriteString(w, d.registered)
			d.mu.Unlock()
		case "PUT":
			_, _ = io.WriteString(w, `[]`)
		default:
			w.WriteHeader(http.StatusNoContent)
		}
	}))
	t.Cleanup(server.Close)
	api, webhooks, applications := discordgo.EndpointAPI, discordgo.EndpointWebhooks, discordgo.EndpointApplications
	discordgo.EndpointAPI, discordgo.EndpointWebhooks = server.URL+"/api/", server.URL+"/api/webhooks/"
	discordgo.EndpointApplications = server.URL + "/api/applications"
	t.Cleanup(func() {
		discordgo.EndpointAPI, discordgo.EndpointWebhooks, discordgo.EndpointApplications = api, webhooks, applications
	})
	session, err := discordgo.New("Bot test")
	if err != nil {
		t.Fatal(err)
	}
	d.session = session
	return d
}

type tadoku struct {
	*httptest.Server
	mu            sync.Mutex
	logs          []string
	hung, release chan struct{}
	refresh       string
	issued        int
	expiresIn     int
	tokenDelay    time.Duration
	gate          chan struct{}
	options       int
	devices       int
	redeemed      map[string]bool
	loseToken     bool
	meBusy        int
}

var fakeUnits = []struct {
	bot.Unit
	rate float32
}{
	{bot.Unit{Key: "pages", ActivityID: 1, Name: "Page"}, 1},
	{bot.Unit{Key: "characters", ActivityID: 1, Name: "Character", LanguageCode: new("jpn")}, 0.0025},
	{bot.Unit{Key: "pages", ActivityID: 3, Name: "Page"}, 10},
}

var fakeOptions = func() bot.Options {
	options := bot.Options{
		Languages: []bot.Language{{Code: "jpn", Name: "Japanese"}, {Code: "kor", Name: "Korean"}},
		Activities: []bot.Activity{
			{ID: 1, Name: "Reading", InputType: "amount_primary"},
			{ID: 2, Name: "Listening", InputType: "time_primary"},
			{ID: 3, Name: "Writing", InputType: "amount_primary"},
		},
	}
	for _, unit := range fakeUnits {
		options.Units = append(options.Units, unit.Unit)
	}
	for _, code := range strings.Fields("cmn fra spa swe fas cym heb lat isl deu nld ita tha rus eng vie dan tur pol " +
		"por ind afr aaa bbb ccc ddd eee") {
		options.Languages = append(options.Languages, bot.Language{Code: code, Name: strings.ToUpper(code)})
	}
	return options
}()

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
// with 400, "forbid" with 403 and "busy" with 429, and holds one described "hang" until release closes, telling hung.
// Like Tadoku, it rotates the refresh token on every refresh and ends the connection when a spent one comes back; it
// rotates before waiting tokenDelay to answer, as a slow Tadoku would. It redeems a device code once, and with
// loseToken drops the connection after redeeming one, without an answer. It answers the next meBusy requests to /me
// with 503. It holds each options request until gate is closed and counts the requests it answers in options. Its
// options, fakeOptions, have 29 languages without Norwegian (nos), so a select of 25 must choose; three activities;
// and pages, which two activities share, and characters, for Japanese only.
func fakeTadoku(t *testing.T) *tadoku {
	f := &tadoku{hung: make(chan struct{}, 1), release: make(chan struct{}), expiresIn: 3600,
		gate: make(chan struct{}), redeemed: map[string]bool{}}
	close(f.gate)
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
		f.mu.Lock()
		f.devices++
		code := "d" + strconv.Itoa(f.devices)
		f.mu.Unlock()
		write(w, 200, `{"device_code":"`+code+`","user_code":"U","verification_uri":"`+f.URL+`/verify",`+
			`"expires_in":60,"interval":1}`)
	})
	mux.HandleFunc("POST /token", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		code := r.FormValue("device_code")
		if r.FormValue("grant_type") == "refresh_token" && r.FormValue("refresh_token") != f.refresh ||
			code != "" && f.redeemed[code] {
			f.mu.Unlock()
			write(w, 400, `{"error":"invalid_grant"}`)
			return
		}
		lose := code != "" && f.loseToken
		if code != "" {
			f.redeemed[code], f.loseToken = true, false
		}
		f.issued++
		f.refresh = "r" + strconv.Itoa(f.issued)
		answer := fmt.Sprintf(`{"access_token":"a%d","refresh_token":%q,"token_type":"Bearer","expires_in":%d}`,
			f.issued, f.refresh, f.expiresIn)
		delay := f.tokenDelay
		f.mu.Unlock()
		if lose {
			panic(http.ErrAbortHandler)
		}
		time.Sleep(delay)
		write(w, 200, answer)
	})
	mux.HandleFunc("GET /api/v1/me", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		busy := f.meBusy > 0
		if busy {
			f.meBusy--
		}
		f.mu.Unlock()
		if busy {
			w.WriteHeader(503)
			return
		}
		write(w, 200, `{"id":"u","display_name":"Alice"}`)
	})

	mux.HandleFunc("GET /api/v1/logs/options", func(w http.ResponseWriter, r *http.Request) {
		f.mu.Lock()
		gate := f.gate
		f.mu.Unlock()
		<-gate
		f.mu.Lock()
		f.options++
		f.mu.Unlock()
		out, _ := json.Marshal(fakeOptions)
		write(w, 200, string(out))
	})

	mux.HandleFunc("POST /api/v1/logs", func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		var entry bot.LogInput
		_ = json.Unmarshal(body, &entry)
		if entry.Description == "hang" {
			f.hung <- struct{}{}
			<-f.release
		}
		if status, ok := map[string]int{"refuse": 400, "forbid": 403, "busy": 429, "hang": 503}[entry.Description]; ok {
			w.WriteHeader(status)
			return
		}
		f.mu.Lock()
		f.logs = append(f.logs, string(body))
		id := len(f.logs)
		f.mu.Unlock()
		var language bot.Language
		var activity bot.Activity
		for _, each := range fakeOptions.Languages {
			if each.Code == entry.LanguageCode {
				language = each
			}
		}
		for _, each := range fakeOptions.Activities {
			if each.ID == entry.ActivityID {
				activity = each
			}
		}
		saved := map[string]any{
			"id":               "log-" + strconv.Itoa(id),
			"language":         language,
			"activity":         map[string]any{"id": activity.ID, "name": activity.Name},
			"duration_seconds": entry.DurationSeconds,
		}
		if entry.UnitKey != "" {
			saved["amount"] = float32(entry.Amount)
			for _, unit := range fakeUnits {
				if unit.Key == entry.UnitKey && unit.Fits(entry.ActivityID, entry.LanguageCode) {
					saved["unit"] = map[string]string{"key": unit.Key, "name": unit.Name}
					saved["score"] = float32(entry.Amount) * unit.rate
				}
			}
		} else {
			rate := map[int]float32{1: 0.2, 2: 0.4, 3: 0.2}[entry.ActivityID]
			saved["score"] = float32(entry.DurationSeconds) / 60 * rate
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

// dialogValues checks a log dialog against Discord's limits for modals and returns each input's value by custom ID:
// a select's default option or a text input's value. It also returns a select's option values, joined by commas,
// under "options:" and its custom ID.
func dialogValues(t *testing.T, name string, data map[string]any) map[string]string {
	t.Helper()
	title, _ := data["title"].(string)
	id, _ := data["custom_id"].(string)
	labels, _ := data["components"].([]any)
	if title == "" || utf8.RuneCountInString(title) > 45 || id == "" || len(id) > 100 || len(labels) == 0 ||
		len(labels) > 5 {
		t.Fatalf("%s: dialog %v breaks Discord's limits", name, data)
	}
	values := map[string]string{}
	for _, each := range labels {
		label := each.(map[string]any)
		text, _ := label["label"].(string)
		description, _ := label["description"].(string)
		input, _ := label["component"].(map[string]any)
		_, deprecated := input["label"]
		_, disabled := input["disabled"]
		if label["type"] != 18.0 || text == "" || len(text) > 45 || len(description) > 100 || input == nil ||
			deprecated || disabled {
			t.Fatalf("%s: dialog component %v, want a label of at most 45 characters around one input", name, label)
		}
		inputID := input["custom_id"].(string)
		switch input["type"] {
		case 3.0:
			options, _ := input["options"].([]any)
			var all []string
			defaults := 0
			for _, each := range options {
				option := each.(map[string]any)
				label, _ := option["label"].(string)
				value, _ := option["value"].(string)
				if label == "" || len(label) > 100 || value == "" || len(value) > 100 || slices.Contains(all, value) {
					t.Fatalf("%s: %s option %v, want a unique value and a label of at most 100", name, inputID, option)
				}
				all = append(all, value)
				if option["default"] == true {
					defaults++
					values[inputID] = value
				}
			}
			if len(options) == 0 || len(options) > 25 || defaults > 1 {
				t.Fatalf("%s: %s options %v, want 1 to 25 with at most one default", name, inputID, options)
			}
			values["options:"+inputID] = strings.Join(all, ",")
		case 4.0:
			value, _ := input["value"].(string)
			limit, _ := input["max_length"].(float64)
			if utf8.RuneCountInString(value) > int(limit) {
				t.Fatalf("%s: %s value %q is longer than its max_length %v", name, inputID, value, limit)
			}
			values[inputID] = value
		default:
			t.Fatalf("%s: dialog input %v, want a string select or text input", name, input)
		}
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

// submit is a log dialog submission as Discord sends it, with each input inside a Label.
func submit(user string, values map[string]string) string {
	return submitAs(user, "log", values)
}

func submitAs(user, customID string, values map[string]string) string {
	var labels []string
	for i, field := range []string{"language", "activity", "amount", "unit", "description"} {
		input := `{"type":4,"id":` + strconv.Itoa(2*i+2) + `,"custom_id":"` + field + `","value":` +
			quote(values[field]) + `}`
		if field == "language" || field == "activity" || field == "unit" {
			selected := "[]"
			if values[field] != "" {
				selected = "[" + quote(values[field]) + "]"
			}
			input = `{"type":3,"id":` + strconv.Itoa(2*i+2) + `,"custom_id":"` + field + `","values":` + selected + `}`
		}
		labels = append(labels, `{"type":18,"id":`+strconv.Itoa(2*i+1)+`,"component":`+input+`}`)
	}
	return `{"id":"i","application_id":"app","type":5,"token":"t","user":{"id":"` + user + `"},` +
		`"data":{"custom_id":` + quote(customID) + `,"components":[` + strings.Join(labels, ",") + `]}}`
}

func quote(s string) string {
	b, _ := json.Marshal(s)
	return string(b)
}
