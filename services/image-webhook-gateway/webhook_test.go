package main

import (
	"bytes"
	"net/http"
	"net/http/httptest"
	"testing"
)

func TestSignatureValidation(t *testing.T) {
	body := []byte(`{"action":"published"}`)
	secret := []byte("secret")

	if !validSignature(secret, body, signature(secret, body)) {
		t.Error("validSignature(secret, body, signature(secret, body)) = false, want true")
	}
	if validSignature(secret, body, "sha256=wrong") {
		t.Error("validSignature(secret, body, \"sha256=wrong\") = true, want false")
	}
	if validSignature(secret, []byte("changed"), signature(secret, body)) {
		t.Error("validSignature(secret, []byte(\"changed\"), signature(secret, body)) = true, want false")
	}
}

func TestParsePackageEvent(t *testing.T) {
	body := []byte(`{
		"action": "published",
		"package": {
			"name": "example/app",
			"package_type": "container",
			"owner": {"login": "example"},
			"package_version": {
				"container_metadata": {"tag": {"name": "prod"}}
			}
		}
	}`)

	event, err := parsePackageEvent(body)
	if err != nil {
		t.Fatalf("parsePackageEvent() error = %v, want nil", err)
	}
	if event.Package.Name != "example/app" {
		t.Errorf("event.Package.Name = %q, want %q", event.Package.Name, "example/app")
	}
}

func TestParsePackageEventRejectsUnusableEvents(t *testing.T) {
	tests := []string{
		`{`,
		`{"action":"deleted"}`,
		`{"action":"published","package":{"package_type":"npm"}}`,
		`{"action":"published","package":{"package_type":"container","name":"app","owner":{"login":"org"}}}`,
	}
	for _, body := range tests {
		_, err := parsePackageEvent([]byte(body))
		if err == nil {
			t.Error("parsePackageEvent() error = nil, want error")
		}
	}
}

func TestHandleWebhookQueuesAuthenticatedEvent(t *testing.T) {
	g := &gateway{
		cfg:   Config{GHCRWebhookSecret: "secret"},
		queue: make(chan webhookEvent, 1),
	}
	g.accepting.Store(true)
	body := []byte(`{
		"action":"published",
		"package":{
			"name":"example/app",
			"package_type":"container",
			"owner":{"login":"example"},
			"package_version":{"name":"prod"}
		}
	}`)
	req := httptest.NewRequest(http.MethodPost, "/webhook?type=ghcr.io", bytes.NewReader(body))
	req.Header.Set("X-GitHub-Event", "package")
	req.Header.Set("X-Hub-Signature-256", signature([]byte("secret"), body))
	response := httptest.NewRecorder()

	g.handleWebhook(response, req)

	if response.Code != http.StatusAccepted {
		t.Errorf("response.Code = %v, want %v", response.Code, http.StatusAccepted)
	}
	queued := <-g.queue
	if !bytes.Equal(queued.body, body) {
		t.Errorf("queued.body = %q, want %q", queued.body, body)
	}
}

func TestHandleWebhookIgnoresAuthenticatedNonProdEvent(t *testing.T) {
	g := &gateway{
		cfg:   Config{GHCRWebhookSecret: "secret"},
		queue: make(chan webhookEvent, 1),
	}
	g.accepting.Store(true)
	body := []byte(`{
		"action":"published",
		"package":{
			"name":"example/app",
			"package_type":"container",
			"owner":{"login":"example"},
			"package_version":{"name":"latest"}
		}
	}`)
	req := httptest.NewRequest(http.MethodPost, "/webhook", bytes.NewReader(body))
	req.Header.Set("X-GitHub-Event", "package")
	req.Header.Set("X-Hub-Signature-256", signature([]byte("secret"), body))
	response := httptest.NewRecorder()

	g.handleWebhook(response, req)

	if response.Code != http.StatusAccepted {
		t.Errorf("response.Code = %v, want %v", response.Code, http.StatusAccepted)
	}
	if len(g.queue) != 0 {
		t.Errorf("len(g.queue) = %d, want 0", len(g.queue))
	}
}

func TestHandleWebhookRejectsInvalidSignature(t *testing.T) {
	g := &gateway{
		cfg:   Config{GHCRWebhookSecret: "secret"},
		queue: make(chan webhookEvent, 1),
	}
	g.accepting.Store(true)
	req := httptest.NewRequest(http.MethodPost, "/webhook", bytes.NewReader([]byte(`{}`)))
	req.Header.Set("X-GitHub-Event", "package")
	req.Header.Set("X-Hub-Signature-256", "sha256=wrong")
	response := httptest.NewRecorder()

	g.handleWebhook(response, req)

	if response.Code != http.StatusUnauthorized {
		t.Errorf("response.Code = %v, want %v", response.Code, http.StatusUnauthorized)
	}
	if len(g.queue) != 0 {
		t.Errorf("len(g.queue) = %d, want 0", len(g.queue))
	}
}
