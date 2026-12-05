package main

import (
	"context"
	"net/http"
	"net/http/httptest"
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
		cfg:       Config{ImageUpdaterWebhookURL: upstream.URL, GHCRWebhookSecret: "secret"},
		http:      upstream.Client(),
		kube:      kube,
		queue:     make(chan webhookEvent, 2),
		pollEvery: time.Millisecond,
	}
	g.queue <- webhookEvent{body: []byte(`{}`)}
	g.queue <- webhookEvent{body: []byte(`{}`)}
	close(g.queue)

	g.runWorker(context.Background())

	mu.Lock()
	defer mu.Unlock()
	if completed != 2 {
		t.Errorf("completed = %v, want %v", completed, 2)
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
