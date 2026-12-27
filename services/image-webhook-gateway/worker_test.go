package main

import (
	"bytes"
	"context"
	"fmt"
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"sync"
	"testing"
	"time"
)

func TestWorkerSerializesUntilReconciliationCompletes(t *testing.T) {
	kube := &fakeImageUpdaterReader{lastCheckedAt: "initial"}
	var mu sync.Mutex
	active := 0
	maxActive := 0
	completed := 0
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		mu.Lock()
		active++
		if active > maxActive {
			maxActive = active
		}
		mu.Unlock()
		kube.setReconciling(true)
		go func() {
			time.Sleep(20 * time.Millisecond)
			mu.Lock()
			active--
			completed++
			value := completed
			mu.Unlock()
			kube.complete(value)
		}()
		w.WriteHeader(http.StatusOK)
	}))
	defer upstream.Close()

	g := &gateway{
		cfg:         Config{ImageUpdaterWebhookURL: upstream.URL, GHCRWebhookSecret: "secret"},
		http:        upstream.Client(),
		kube:        kube,
		queue:       make(chan webhookEvent, 2),
		pollEvery:   time.Millisecond,
		repeatAfter: 10 * time.Millisecond,
	}
	g.queue <- webhookEvent{body: []byte(`{}`)}
	g.queue <- webhookEvent{body: []byte(`{}`)}
	close(g.queue)

	g.runWorker(context.Background())

	mu.Lock()
	defer mu.Unlock()
	if completed != 3 {
		t.Errorf("completed = %v, want %v", completed, 3)
	}
	if maxActive != 1 {
		t.Errorf("maxActive = %v, want %v", maxActive, 1)
	}
}

func TestWorkerStopsAtDrainDeadline(t *testing.T) {
	tests := []struct {
		name        string
		reconciling bool
		status      int
	}{
		{name: "ImageUpdater never becomes idle", reconciling: true, status: http.StatusOK},
		{name: "Image Updater webhook keeps failing", reconciling: false, status: http.StatusBadGateway},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
				w.WriteHeader(tt.status)
			}))
			t.Cleanup(upstream.Close)
			g := &gateway{
				cfg:       Config{ImageUpdaterWebhookURL: upstream.URL, GHCRWebhookSecret: "secret"},
				http:      upstream.Client(),
				kube:      &fakeImageUpdaterReader{lastCheckedAt: "initial", reconciling: tt.reconciling},
				queue:     make(chan webhookEvent, 2),
				pollEvery: time.Millisecond,
			}
			g.queue <- webhookEvent{body: []byte(`{}`)}
			g.queue <- webhookEvent{body: []byte(`{}`)}
			close(g.queue)
			ctx, cancel := context.WithTimeout(context.Background(), 50*time.Millisecond)
			t.Cleanup(cancel)

			stopped := make(chan struct{})
			go func() {
				defer close(stopped)
				g.runWorker(ctx)
			}()

			select {
			case <-stopped:
			case <-time.After(2 * time.Second):
				t.Fatal("worker still draining 2s after its 50ms drain deadline")
			}
		})
	}
}

func TestWorkerRepeatsProdEventOnce(t *testing.T) {
	updater := newStandInUpdater(t)
	g := updater.gateway(50 * time.Millisecond)
	stopped := startWorker(g, context.Background())

	postPackageEvent(t, g, "app", "latest", "1")
	body := postPackageEvent(t, g, "app", "prod", "1")
	updater.waitForForwards(t, 2)
	close(g.queue)
	waitForStop(t, stopped)

	forwards := updater.received()
	if len(forwards) != 2 {
		t.Fatalf("len(forwards) = %d, want 2", len(forwards))
	}
	for i, forward := range forwards {
		if forward.body != string(body) {
			t.Errorf("forwards[%d].body = %q, want %q", i, forward.body, body)
		}
	}
	if gap := forwards[1].at.Sub(forwards[0].at); gap < g.repeatAfter {
		t.Errorf("repeat arrived %v after the first delivery, want at least %v", gap, g.repeatAfter)
	}
}

func TestWorkerRepeatsOnlyTheLastEventOfEachPackage(t *testing.T) {
	updater := newStandInUpdater(t)
	g := updater.gateway(50 * time.Millisecond)
	first := postPackageEvent(t, g, "app", "prod", "1")
	app := postPackageEvent(t, g, "app", "prod", "2")
	web := postPackageEvent(t, g, "web", "prod", "1")
	close(g.queue)

	g.runWorker(context.Background())

	want := []string{string(first), string(app), string(web), string(app), string(web)}
	if got := updater.bodies(); !slices.Equal(got, want) {
		t.Errorf("forwards = %q, want %q", got, want)
	}
	updater.mu.Lock()
	defer updater.mu.Unlock()
	if updater.maxActive != 1 {
		t.Errorf("updater.maxActive = %d, want 1", updater.maxActive)
	}
}

func TestWorkerTakesQueuedEventsBeforeDueRepeats(t *testing.T) {
	updater := newStandInUpdater(t)
	g := updater.gateway(time.Millisecond)
	var want []string
	for version := range 4 {
		for _, name := range []string{"app", "web"} {
			want = append(want, string(postPackageEvent(t, g, name, "prod", fmt.Sprint(version))))
		}
	}
	want = append(want, want[6:]...)
	close(g.queue)

	g.runWorker(context.Background())

	if got := updater.bodies(); !slices.Equal(got, want) {
		t.Errorf("forwards = %q, want %q", got, want)
	}
}

func TestWorkerDeliversPendingRepeatWhileDraining(t *testing.T) {
	updater := newStandInUpdater(t)
	g := updater.gateway(100 * time.Millisecond)
	stopped := startWorker(g, context.Background())

	postPackageEvent(t, g, "app", "prod", "1")
	updater.waitForForwards(t, 1)
	close(g.queue)
	waitForStop(t, stopped)

	if forwards := updater.received(); len(forwards) != 2 {
		t.Errorf("len(forwards) = %d, want 2", len(forwards))
	}
}

func TestWorkerAbandonsPendingRepeatAtDrainDeadline(t *testing.T) {
	updater := newStandInUpdater(t)
	g := updater.gateway(time.Hour)
	ctx, cancel := context.WithCancel(context.Background())
	t.Cleanup(cancel)
	stopped := startWorker(g, ctx)

	postPackageEvent(t, g, "app", "prod", "1")
	updater.waitForForwards(t, 1)
	close(g.queue)
	select {
	case <-stopped:
		t.Fatal("worker stopped before the drain deadline with a repeat pending")
	case <-time.After(100 * time.Millisecond):
	}
	cancel()
	waitForStop(t, stopped)

	if forwards := updater.received(); len(forwards) != 1 {
		t.Errorf("len(forwards) = %d, want 1", len(forwards))
	}
}

type forward struct {
	body string
	at   time.Time
}

type standInUpdater struct {
	server    *httptest.Server
	kube      *fakeImageUpdaterReader
	mu        sync.Mutex
	forwards  []forward
	active    int
	maxActive int
}

func newStandInUpdater(t *testing.T) *standInUpdater {
	u := &standInUpdater{kube: &fakeImageUpdaterReader{lastCheckedAt: "initial"}}
	u.server = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		body, _ := io.ReadAll(r.Body)
		u.mu.Lock()
		u.forwards = append(u.forwards, forward{body: string(body), at: time.Now()})
		sequence := len(u.forwards)
		u.active++
		u.maxActive = max(u.maxActive, u.active)
		u.mu.Unlock()
		u.kube.setReconciling(true)
		go func() {
			time.Sleep(5 * time.Millisecond)
			u.mu.Lock()
			u.active--
			u.mu.Unlock()
			u.kube.complete(sequence)
		}()
		w.WriteHeader(http.StatusOK)
	}))
	t.Cleanup(u.server.Close)
	return u
}

func (u *standInUpdater) gateway(repeatAfter time.Duration) *gateway {
	g := &gateway{
		cfg:         Config{ImageUpdaterWebhookURL: u.server.URL, GHCRWebhookSecret: "secret"},
		http:        u.server.Client(),
		kube:        u.kube,
		queue:       make(chan webhookEvent, 8),
		pollEvery:   time.Millisecond,
		repeatAfter: repeatAfter,
	}
	g.accepting.Store(true)
	return g
}

func (u *standInUpdater) received() []forward {
	u.mu.Lock()
	defer u.mu.Unlock()
	return slices.Clone(u.forwards)
}

func (u *standInUpdater) bodies() []string {
	var bodies []string
	for _, forward := range u.received() {
		bodies = append(bodies, forward.body)
	}
	return bodies
}

func (u *standInUpdater) waitForForwards(t *testing.T, want int) {
	t.Helper()
	deadline := time.Now().Add(5 * time.Second)
	for len(u.received()) < want {
		if time.Now().After(deadline) {
			t.Fatalf("len(forwards) = %d after 5s, want %d", len(u.received()), want)
		}
		time.Sleep(time.Millisecond)
	}
}

func startWorker(g *gateway, ctx context.Context) <-chan struct{} {
	stopped := make(chan struct{})
	go func() {
		defer close(stopped)
		g.runWorker(ctx)
	}()
	return stopped
}

func waitForStop(t *testing.T, stopped <-chan struct{}) {
	t.Helper()
	select {
	case <-stopped:
	case <-time.After(5 * time.Second):
		t.Fatal("worker still running after 5s")
	}
}

func postPackageEvent(t *testing.T, g *gateway, name, tag, version string) []byte {
	t.Helper()
	body := []byte(fmt.Sprintf(
		`{"action":"published","package":{"name":%q,"package_type":"container","owner":{"login":"example"},`+
			`"package_version":{"version":%q,"container_metadata":{"tag":{"name":%q}}}}}`,
		name, version, tag,
	))
	req := httptest.NewRequest(http.MethodPost, "/webhook", bytes.NewReader(body))
	req.Header.Set("X-GitHub-Event", "package")
	req.Header.Set("X-Hub-Signature-256", signature([]byte("secret"), body))
	response := httptest.NewRecorder()
	g.handleWebhook(response, req)
	if response.Code != http.StatusAccepted {
		t.Fatalf("response.Code = %v, want %v", response.Code, http.StatusAccepted)
	}
	return body
}

type fakeImageUpdaterReader struct {
	mu            sync.Mutex
	lastCheckedAt string
	reconciling   bool
}

func (f *fakeImageUpdaterReader) get(context.Context) (*imageUpdater, error) {
	f.mu.Lock()
	defer f.mu.Unlock()
	resource := &imageUpdater{}
	resource.Status.LastCheckedAt = f.lastCheckedAt
	status := "False"
	if f.reconciling {
		status = "True"
	}
	resource.Status.Conditions = append(resource.Status.Conditions, struct {
		Type    string `json:"type"`
		Status  string `json:"status"`
		Reason  string `json:"reason"`
		Message string `json:"message"`
	}{Type: "Reconciling", Status: status})
	return resource, nil
}

func (f *fakeImageUpdaterReader) setReconciling(value bool) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.reconciling = value
}

func (f *fakeImageUpdaterReader) complete(sequence int) {
	f.mu.Lock()
	defer f.mu.Unlock()
	f.lastCheckedAt = time.Unix(int64(sequence), 0).UTC().Format(time.RFC3339Nano)
	f.reconciling = false
}
