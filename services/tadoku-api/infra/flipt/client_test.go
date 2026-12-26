package flipt

import (
	"context"
	"errors"
	"fmt"
	"maps"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"
	"time"

	featureflags "github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
	fliptsdk "go.flipt.io/flipt-client"
)

func TestClientMapsSuccessfulAndStaleBooleanDecisions(t *testing.T) {
	tests := []struct {
		name      string
		stateErr  error
		wantStale bool
	}{
		{name: "fresh"},
		{name: "last known good after provider outage", stateErr: errors.New("provider unavailable"), wantStale: true},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			sdk := &fakeSDKClient{
				response: &fliptsdk.BooleanEvaluationResponse{
					Enabled: true,
					FlagKey: "fixture-flag",
					Reason:  "MATCH_EVALUATION_REASON",
				},
				stateErr: tt.stateErr,
			}
			client := &Client{client: sdk}
			request := featureflags.EvaluationRequest{
				FlagKey:  "fixture-flag",
				EntityID: "4c47b265-6987-4bc1-8933-006168a31793",
				Context:  map[string]string{"authenticated": "true"},
			}

			result, err := client.EvaluateBoolean(context.Background(), request)

			if err != nil {
				t.Fatalf("client.EvaluateBoolean() error = %v, want nil", err)
			}
			if !result.Enabled {
				t.Error("result.Enabled = false, want true")
			}
			if result.Reason != "MATCH_EVALUATION_REASON" {
				t.Errorf("result.Reason = %q, want %q", result.Reason, "MATCH_EVALUATION_REASON")
			}
			if result.Stale != tt.wantStale {
				t.Errorf("result.Stale = %v, want %v", result.Stale, tt.wantStale)
			}
			if sdk.request == nil {
				t.Fatal("sdk.request = nil, want non-nil")
			}
			if sdk.request.FlagKey != request.FlagKey {
				t.Errorf("sdk.request.FlagKey = %v, want %v", sdk.request.FlagKey, request.FlagKey)
			}
			if sdk.request.EntityID != request.EntityID {
				t.Errorf("sdk.request.EntityID = %v, want %v", sdk.request.EntityID, request.EntityID)
			}
			if !maps.Equal(sdk.request.Context, request.Context) {
				t.Errorf("sdk.request.Context = %v, want %v", sdk.request.Context, request.Context)
			}
		})
	}
}

func TestClientRejectsMalformedAndMissingResponses(t *testing.T) {
	tests := []struct {
		name      string
		sdk       *fakeSDKClient
		wantError error
	}{
		{name: "nil response", sdk: &fakeSDKClient{}, wantError: featureflags.ErrInvalidResponse},
		{name: "wrong flag", sdk: &fakeSDKClient{response: &fliptsdk.BooleanEvaluationResponse{FlagKey: "different"}}, wantError: featureflags.ErrInvalidResponse},
		{name: "missing flag", sdk: &fakeSDKClient{err: errors.New("flag not found")}, wantError: featureflags.ErrFlagNotFound},
	}

	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			client := &Client{client: tt.sdk}
			_, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{FlagKey: "fixture-flag"})
			if tt.wantError != nil {
				if !errors.Is(err, tt.wantError) {
					t.Errorf("client.EvaluateBoolean() error = %v, want %v", err, tt.wantError)
				}
			} else {
				if err == nil {
					t.Error("client.EvaluateBoolean() error = nil, want error")
				}
			}
		})
	}
}

func TestClientHonorsCancellationWithoutCallingSDK(t *testing.T) {
	ctx, cancel := context.WithCancel(context.Background())
	cancel()
	sdk := &fakeSDKClient{response: &fliptsdk.BooleanEvaluationResponse{FlagKey: "fixture-flag"}}
	client := &Client{client: sdk}

	_, err := client.EvaluateBoolean(ctx, featureflags.EvaluationRequest{FlagKey: "fixture-flag"})

	if !errors.Is(err, context.Canceled) {
		t.Errorf("client.EvaluateBoolean() error = %v, want %v", err, context.Canceled)
	}
	if sdk.request != nil {
		t.Errorf("sdk.request = %+v, want nil", sdk.request)
	}
}

const sdkStartupTimeout = 10 * time.Second

func TestNewUsesFallbackWhenFliptIsEmptyOrUnavailable(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK client")
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.URL.Path != "/internal/v1/evaluation/snapshot/namespace/default" {
			t.Errorf(
				"request.URL.Path = %q, want %q",
				request.URL.Path,
				"/internal/v1/evaluation/snapshot/namespace/default",
			)
		}
		if got := request.Header.Get("x-flipt-environment"); got != "local" {
			t.Errorf("request.Header.Get(\"x-flipt-environment\") = %q, want %q", got, "local")
		}
		http.NotFound(response, request)
	}))
	t.Cleanup(server.Close)
	observer := &recordingObserver{}

	client, err := New(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Minute,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, observer)

	if err != nil {
		t.Fatalf("New() error = %v, want nil", err)
	}
	closeOnCleanup(t, client)
	waitFor(t, 10*time.Second, 10*time.Millisecond, func() bool {
		_, _, providerErrors := observer.snapshot()
		return slices.Contains(providerErrors, "fetch")
	})
	statuses, _, _ := observer.snapshot()
	if len(statuses) == 0 {
		t.Fatal("len(statuses) = 0, want at least 1")
	}
	for _, status := range statuses {
		if status != featureflags.InitializationStatusFallback {
			t.Errorf("status = %v, want %v", status, featureflags.InitializationStatusFallback)
		}
	}
	_, err = client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{FlagKey: "fixture-flag", EntityID: "4c47b265-6987-4bc1-8933-006168a31793"})
	if err == nil {
		t.Fatal("client.EvaluateBoolean() error = nil, want error")
	}
	if errors.Is(err, featureflags.ErrFlagNotFound) {
		t.Errorf("client.EvaluateBoolean() error = %v, want not %v", err, featureflags.ErrFlagNotFound)
	}
}

func TestNewDoesNotMarkMalformedSnapshotAsFresh(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK client")
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		response.WriteHeader(http.StatusOK)
		_, _ = response.Write([]byte(`{"version":`))
	}))
	t.Cleanup(server.Close)
	observer := &recordingObserver{}

	client, err := New(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Minute,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, observer)
	if client != nil {
		closeOnCleanup(t, client)
	}

	if err == nil {
		t.Error("New() error = nil, want error")
	}
	_, refreshes, providerErrors := observer.snapshot()
	if refreshes != 0 {
		t.Errorf("refreshes = %v, want 0", refreshes)
	}
	if !slices.Contains(providerErrors, "fetch") {
		t.Errorf("providerErrors = %v, want containing %q", providerErrors, "fetch")
	}
}

func TestNewDoesNotMarkSemanticallyInvalidSnapshotAsFresh(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK client")
	invalidSnapshot := strings.Replace(booleanSnapshot(nil), `"rollouts": []`, `"rollouts": {}`, 1)
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		response.WriteHeader(http.StatusOK)
		_, _ = response.Write([]byte(invalidSnapshot))
	}))
	t.Cleanup(server.Close)
	observer := &recordingObserver{}

	client, err := New(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Minute,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, observer)
	if client != nil {
		closeOnCleanup(t, client)
	}

	if err == nil {
		t.Error("New() error = nil, want error")
	}
	statuses, refreshes, providerErrors := observer.snapshot()
	if refreshes != 0 {
		t.Errorf("refreshes = %v, want 0", refreshes)
	}
	want := []featureflags.InitializationStatus{featureflags.InitializationStatusError}
	if !slices.Equal(statuses, want) {
		t.Errorf("statuses = %v, want %v", statuses, want)
	}
	if !slices.Contains(providerErrors, "initialization") {
		t.Errorf("providerErrors = %v, want containing %q", providerErrors, "initialization")
	}
}

func TestPinnedSDKSupportsNamedAndStickyPercentageTargeting(t *testing.T) {
	t.Run("named UUID", func(t *testing.T) {
		targetedID := "4c47b265-6987-4bc1-8933-006168a31793"
		client := newSnapshotClient(t, booleanSnapshot([]string{fmt.Sprintf(`{
                    "type": "SEGMENT_ROLLOUT_TYPE",
                    "rank": 1,
                    "segment": {
                        "value": true,
                        "segmentOperator": "OR_SEGMENT_OPERATOR",
                        "segments": [{
                                "key": "named-maintainer",
                                "matchType": "ANY_SEGMENT_MATCH_TYPE",
                                "constraints": [{
                                    "type": "ENTITY_ID_CONSTRAINT_COMPARISON_TYPE",
                                    "property": "entity",
                                    "operator": "eq",
                                    "value": %q
                                }]
                            }]
                    }
                }`, targetedID)}))

		targeted, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
			FlagKey: "fixture-flag", EntityID: targetedID,
		})
		if err != nil {
			t.Fatalf("client.EvaluateBoolean() error = %v, want nil", err)
		}
		other, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
			FlagKey: "fixture-flag", EntityID: "978dc423-2868-481f-b30d-4a88cf791903",
		})
		if err != nil {
			t.Fatalf("client.EvaluateBoolean() error = %v, want nil", err)
		}
		if !targeted.Enabled {
			t.Error("targeted.Enabled = false, want true")
		}
		if other.Enabled {
			t.Error("other.Enabled = true, want false")
		}
	})

	t.Run("sticky percentage", func(t *testing.T) {
		client := newSnapshotClient(t, booleanSnapshot([]string{`{
                    "type": "THRESHOLD_ROLLOUT_TYPE",
                    "rank": 1,
                    "threshold": {"percentage": 50.0, "value": true}
                }`}))
		seen := map[bool]bool{}
		for i := range 100 {
			entityID := fmt.Sprintf("00000000-0000-4000-8000-%012d", i)
			first, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
				FlagKey: "fixture-flag", EntityID: entityID,
			})
			if err != nil {
				t.Fatalf("client.EvaluateBoolean() error = %v, want nil", err)
			}
			seen[first.Enabled] = true
			for range 3 {
				repeated, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
					FlagKey: "fixture-flag", EntityID: entityID,
				})
				if err != nil {
					t.Fatalf("client.EvaluateBoolean() error = %v, want nil", err)
				}
				if repeated.Enabled != first.Enabled {
					t.Errorf("repeated.Enabled = %v, want %v", repeated.Enabled, first.Enabled)
				}
			}
		}
		if want := map[bool]bool{false: true, true: true}; !maps.Equal(seen, want) {
			t.Errorf("seen = %v, want %v", seen, want)
		}
	})
}

func closeOnCleanup(t *testing.T, client *Client) {
	t.Helper()
	t.Cleanup(func() {
		if err := client.Close(context.Background()); err != nil {
			t.Fatalf("client.Close() error = %v, want nil", err)
		}
	})
}

func waitFor(t *testing.T, timeout, tick time.Duration, condition func() bool) {
	t.Helper()
	deadline := time.Now().Add(timeout)
	for !condition() {
		if time.Now().After(deadline) {
			t.Fatalf("condition not met within %v", timeout)
		}
		time.Sleep(tick)
	}
}

func newSnapshotClient(t *testing.T, snapshot string) *Client {
	t.Helper()
	serialtest.Require(t, "a real Flipt SDK client")
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		response.Header().Set("ETag", `"fixture"`)
		_, _ = response.Write([]byte(snapshot))
	}))
	t.Cleanup(server.Close)
	client, err := New(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Minute,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, nil)
	if err != nil {
		t.Fatalf("New() error = %v, want nil", err)
	}
	closeOnCleanup(t, client)
	return client
}

func TestConfigRequiresExplicitSafeBounds(t *testing.T) {
	valid := Config{
		URL:            "http://oathkeeper-proxy.default:4455/flipt",
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: 30 * time.Second,
		RequestTimeout: 5 * time.Second,
		StartupTimeout: 3 * time.Second,
	}
	if err := valid.validate(); err != nil {
		t.Fatalf("valid.validate() error = %v, want nil", err)
	}

	tests := []struct {
		name   string
		mutate func(*Config)
	}{
		{name: "relative URL", mutate: func(cfg *Config) { cfg.URL = "/flipt" }},
		{name: "environment", mutate: func(cfg *Config) { cfg.Environment = "" }},
		{name: "namespace", mutate: func(cfg *Config) { cfg.Namespace = "" }},
		{name: "update interval", mutate: func(cfg *Config) { cfg.UpdateInterval = time.Millisecond }},
		{name: "request timeout", mutate: func(cfg *Config) { cfg.RequestTimeout = time.Millisecond }},
		{name: "startup timeout", mutate: func(cfg *Config) { cfg.StartupTimeout = 0 }},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			cfg := valid
			tt.mutate(&cfg)
			if err := cfg.validate(); err == nil {
				t.Error("cfg.validate() error = nil, want error")
			}
		})
	}
}

func TestNewReturnsAtStartupBudgetAndInstallsClientAfterRecovery(t *testing.T) {
	release := make(chan struct{})
	sdk := &fakeSDKClient{
		response: &fliptsdk.BooleanEvaluationResponse{
			Enabled: true,
			FlagKey: "fixture-flag",
			Reason:  "MATCH_EVALUATION_REASON",
		},
	}
	observer := &recordingObserver{}
	started := time.Now()
	client, err := newClient(context.Background(), Config{
		URL:            "http://flipt.test/flipt",
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Minute,
		RequestTimeout: time.Second,
		StartupTimeout: 10 * time.Millisecond,
	}, observer, func(ctx context.Context, _ ...fliptsdk.Option) (sdkClient, error) {
		<-release
		ctx.Value(initialFetchKey{}).(*initialFetch).succeeded.Store(true)
		return sdk, nil
	})

	if err != nil {
		t.Fatalf("newClient() error = %v, want nil", err)
	}
	if got := time.Since(started); got >= time.Second {
		t.Errorf("time.Since(started) = %v, want less than %v", got, time.Second)
	}
	_, err = client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{FlagKey: "fixture-flag"})
	if err == nil {
		t.Error("client.EvaluateBoolean() error = nil, want error")
	}

	close(release)
	waitFor(t, time.Second, 10*time.Millisecond, func() bool {
		result, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{FlagKey: "fixture-flag"})
		return err == nil && result.Enabled
	})
	statuses, _, _ := observer.snapshot()
	if want := []featureflags.InitializationStatus{
		featureflags.InitializationStatusFallback,
		featureflags.InitializationStatusReady,
	}; !slices.Equal(statuses, want) {
		t.Errorf("statuses = %v, want %v", statuses, want)
	}
	if err := client.Close(context.Background()); err != nil {
		t.Fatalf("client.Close() error = %v, want nil", err)
	}
}

func TestCloseReleasesSDK(t *testing.T) {
	sdk := &fakeSDKClient{}
	client := &Client{client: sdk}
	if err := client.Close(context.Background()); err != nil {
		t.Fatalf("client.Close() error = %v, want nil", err)
	}
	if !sdk.closed {
		t.Error("sdk.closed = false, want true")
	}
}

func TestSDKUsesMappedTenantNamespaceAndTestEnvironment(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK client")
	const namespace = "e2e_flipt-0123abcd"
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, request *http.Request) {
		if request.URL.Path != "/internal/v1/evaluation/snapshot/namespace/"+namespace ||
			request.Header.Get("x-flipt-environment") != "test" {
			t.Errorf("SDK target path=%q environment=%q", request.URL.Path, request.Header.Get("x-flipt-environment"))
			http.NotFound(response, request)
			return
		}
		snapshot := strings.Replace(booleanSnapshot(nil), `"key": "default"`, `"key": "`+namespace+`"`, 1)
		snapshot = strings.Replace(snapshot, `"enabled": false`, `"enabled": true`, 1)
		_, _ = response.Write([]byte(snapshot))
	}))
	t.Cleanup(server.Close)

	client, err := New(t.Context(), Config{
		URL:            server.URL,
		Environment:    "test",
		Namespace:      namespace,
		UpdateInterval: time.Minute,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, nil)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := client.Close(context.Background()); err != nil {
			t.Error(err)
		}
	})

	result, err := client.EvaluateBoolean(t.Context(), featureflags.EvaluationRequest{
		FlagKey:  "fixture-flag",
		EntityID: "11111111-1111-4111-8111-111111111111",
	})
	if err != nil || !result.Enabled || result.Stale {
		t.Fatalf("mapped SDK evaluation result=%+v error=%v", result, err)
	}
}
