package main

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
	"strconv"
	"strings"
	"sync"
	"testing"
	"time"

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
	d := &discord{}
	server := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		var body map[string]any
		_ = json.NewDecoder(r.Body).Decode(&body)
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
// with 400, "forbid" with 403 and "busy" with 429, and holds one described "hang" until release closes, telling hung.
// Like Tadoku, it rotates the refresh token on every refresh and ends the connection when a spent one comes back; it
// rotates before waiting tokenDelay to answer, as a slow Tadoku would.
func fakeTadoku(t *testing.T) *tadoku {
	f := &tadoku{hung: make(chan struct{}, 1), release: make(chan struct{}), expiresIn: 3600}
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
		f.mu.Lock()
		if r.FormValue("grant_type") == "refresh_token" && r.FormValue("refresh_token") != f.refresh {
			f.mu.Unlock()
			write(w, 400, `{"error":"invalid_grant"}`)
			return
		}
		f.issued++
		f.refresh = "r" + strconv.Itoa(f.issued)
		answer := fmt.Sprintf(`{"access_token":"a%d","refresh_token":%q,"token_type":"Bearer","expires_in":%d}`,
			f.issued, f.refresh, f.expiresIn)
		delay := f.tokenDelay
		f.mu.Unlock()
		time.Sleep(delay)
		write(w, 200, answer)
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
