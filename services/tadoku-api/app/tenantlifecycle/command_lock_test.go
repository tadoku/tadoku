package tenantlifecycle_test

import (
	"net/http"
	"net/http/httptest"
	"net/http/httputil"
	"net/url"
	"strings"
	"sync"
	"testing"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/app/tenantlifecycle"
	"github.com/tadoku/tadoku/services/tadoku-api/features/leaderboard"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/flipt"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/fliptmanagement"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/valkey"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testflipt"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testvalkey"
)

// Provision and teardown of one tenant serialize across processes whatever their caller: a teardown that starts while
// a provision is still seeding Flipt waits for it, so it cannot leave the provision's namespace behind.
func TestLifecycleCommandsSerializePerTenant(t *testing.T) {
	db, err := testpostgres.New(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	fliptFixture := testflipt.New()
	t.Cleanup(fliptFixture.Close)
	rawURL, err := testvalkey.URL()
	if err != nil {
		t.Fatal(err)
	}
	client, err := valkey.Open(t.Context(), rawURL, 5*time.Second)
	if client != nil {
		t.Cleanup(client.Close)
	}
	if err != nil {
		t.Fatal(err)
	}
	targets, err := flipt.NewTargets("local", "default", "test")
	if err != nil {
		t.Fatal(err)
	}

	upstream, err := url.Parse(fliptFixture.URL())
	if err != nil {
		t.Fatal(err)
	}
	reached := make(chan struct{})
	release := make(chan struct{})
	var once sync.Once
	proxy := httputil.NewSingleHostReverseProxy(upstream)
	held := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		once.Do(func() { close(reached) })
		<-release
		proxy.ServeHTTP(response, request)
	}))
	t.Cleanup(held.Close)

	pool := lifecyclePool(t, db)
	application := func(rawURL string) *tenantlifecycle.Application {
		management, err := fliptmanagement.NewClient(fliptmanagement.Config{
			URL: rawURL, Targets: targets, HTTPClient: &http.Client{Timeout: 10 * time.Second},
		})
		if err != nil {
			t.Fatal(err)
		}
		return tenantlifecycle.NewApplication(pool, leaderboard.NewCache(client, time.Second), management)
	}
	features, err := fliptmanagement.ParseFeatures(strings.NewReader(`version: "1.6"
namespace:
  key: default
flags: []
segments: []
`))
	if err != nil {
		t.Fatal(err)
	}
	key := lifecycleKey(t, "serialized")

	provisioned := make(chan error, 1)
	go func() { provisioned <- application(held.URL).Provision(t.Context(), key, features) }()
	select {
	case <-reached:
	case err := <-provisioned:
		t.Fatalf("provision finished before it reached Flipt: %v", err)
	}
	tornDown := make(chan error, 1)
	go func() { tornDown <- application(fliptFixture.URL()).Teardown(t.Context(), key) }()
	select {
	case err := <-tornDown:
		close(release)
		t.Fatalf("teardown finished while provision was still seeding Flipt: %v", err)
	case <-time.After(500 * time.Millisecond):
	}
	close(release)
	if err := <-provisioned; err != nil {
		t.Fatalf("provision: %v", err)
	}
	if err := <-tornDown; err != nil {
		t.Fatalf("teardown: %v", err)
	}
	if fliptFixture.Exists(key.Key()) {
		t.Error("teardown left the provisioned Flipt namespace behind")
	}
}
