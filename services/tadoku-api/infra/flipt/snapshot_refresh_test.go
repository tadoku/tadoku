package flipt

import (
	"context"
	"errors"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"sync"
	"sync/atomic"
	"testing"
	"time"

	featureflags "github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
	fliptsdk "go.flipt.io/flipt-client"
)

func TestClientClearsStaleAfterUnchangedSnapshotRecovers(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK client")
	var mode atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		switch mode.Load() {
		case 0:
			response.Header().Set("ETag", `"v1"`)
			_, _ = response.Write([]byte(booleanSnapshot(nil)))
		case 1:
			response.WriteHeader(http.StatusNotFound)
		default:
			response.WriteHeader(http.StatusNotModified)
		}
	}))
	t.Cleanup(server.Close)
	observer := &recordingObserver{}
	client, err := New(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Second,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, observer)
	if err != nil {
		t.Fatalf("New() error = %v, want nil", err)
	}
	closeOnCleanup(t, client)

	mode.Store(1)
	waitFor(t, 3*time.Second, 20*time.Millisecond, func() bool {
		return client.client.Err() != nil
	})
	mode.Store(2)
	waitFor(t, 4*time.Second, 20*time.Millisecond, func() bool {
		_, refreshes, _ := observer.snapshot()
		return refreshes >= 3
	})

	result, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
		FlagKey:  "fixture-flag",
		EntityID: "4c47b265-6987-4bc1-8933-006168a31793",
	})
	if err != nil {
		t.Fatalf("client.EvaluateBoolean() error = %v, want nil", err)
	}
	if result.Stale {
		t.Error("result.Stale = true, want false")
	}
}

func TestClientConfirmsChangedSnapshotAfterRecovery(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK client")
	var mode atomic.Int32
	changedServed := make(chan struct{})
	var changedOnce sync.Once
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		switch mode.Load() {
		case 0:
			response.Header().Set("ETag", `"v1"`)
			_, _ = response.Write([]byte(booleanSnapshot(nil)))
		case 1:
			response.WriteHeader(http.StatusNotFound)
		case 2:
			response.Header().Set("ETag", `"v2"`)
			changedOnce.Do(func() { close(changedServed) })
			changed := strings.Replace(booleanSnapshot(nil), `"enabled": false`, `"enabled": true`, 1)
			_, _ = response.Write([]byte(changed))
		default:
			response.WriteHeader(http.StatusNotModified)
		}
	}))
	t.Cleanup(server.Close)
	observer := &recordingObserver{}
	client, err := New(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Second,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, observer)
	if err != nil {
		t.Fatalf("New() error = %v, want nil", err)
	}
	closeOnCleanup(t, client)

	mode.Store(1)
	waitFor(t, 3*time.Second, 20*time.Millisecond, func() bool { return client.client.Err() != nil })
	mode.Store(2)
	select {
	case <-changedServed:
	case <-time.After(3 * time.Second):
		t.Fatal("changed snapshot was not fetched")
	}
	waitFor(t, 3*time.Second, 20*time.Millisecond, func() bool { return client.client.Err() == nil })
	_, refreshesBeforeEvaluation, _ := observer.snapshot()
	if refreshesBeforeEvaluation != 1 {
		t.Errorf("refreshesBeforeEvaluation = %v, want %v", refreshesBeforeEvaluation, 1)
	}

	result, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
		FlagKey:  "fixture-flag",
		EntityID: "4c47b265-6987-4bc1-8933-006168a31793",
	})
	if err != nil {
		t.Fatalf("client.EvaluateBoolean() error = %v, want nil", err)
	}
	if !result.Enabled {
		t.Error("result.Enabled = false, want true")
	}
	if result.Stale {
		t.Error("result.Stale = true, want false")
	}
	_, refreshesAfterEvaluation, _ := observer.snapshot()
	if refreshesAfterEvaluation != 2 {
		t.Errorf("refreshesAfterEvaluation = %v, want %v", refreshesAfterEvaluation, 2)
	}
}

func TestClientNeverReportsMissingFlagsFromTheStartupFallbackEngine(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK client")
	rejected := strings.Replace(booleanSnapshot(nil), `"rollouts": []`, `"rollouts": {}`, 1)
	var served atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		if served.Add(1) == 1 {
			response.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		_, _ = response.Write([]byte(rejected))
	}))
	t.Cleanup(server.Close)
	client, err := New(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Second,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, &recordingObserver{})
	if err != nil {
		t.Fatalf("New() error = %v, want nil", err)
	}
	closeOnCleanup(t, client)

	waitFor(t, 10*time.Second, 20*time.Millisecond, func() bool { return served.Load() >= 4 })
	_, err = client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
		FlagKey:  "other-flag",
		EntityID: "tadoku/prod",
	})
	if err == nil {
		t.Fatal("client.EvaluateBoolean() error = nil, want error")
	}
	if errors.Is(err, featureflags.ErrFlagNotFound) {
		t.Errorf("client.EvaluateBoolean() error = %v, want not %v", err, featureflags.ErrFlagNotFound)
	}
}

func TestClientNeverInstallsAFailedStartAfterARejectedUpdate(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK client")
	rejected := strings.Replace(booleanSnapshot(nil), `"rollouts": []`, `"rollouts": {}`, 1)
	enabled := strings.Replace(booleanSnapshot(nil), `"enabled": false`, `"enabled": true`, 1)
	const (
		outage int32 = iota
		rejecting
		serving
	)
	var mode, rejections atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		switch mode.Load() {
		case outage:
			response.WriteHeader(http.StatusServiceUnavailable)
		case rejecting:
			rejections.Add(1)
			_, _ = response.Write([]byte(rejected))
		default:
			_, _ = response.Write([]byte(enabled))
		}
	}))
	t.Cleanup(server.Close)

	var opens atomic.Int32
	held := make(chan *fliptsdk.Client, 1)
	released := make(chan struct{})
	release := sync.OnceFunc(func() { close(released) })
	t.Cleanup(release)
	observer := &recordingObserver{}
	client, err := newClient(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Second,
		RequestTimeout: time.Second,
		StartupTimeout: 100 * time.Millisecond,
	}, observer, func(ctx context.Context, options ...fliptsdk.Option) (sdkClient, error) {
		sdk, err := fliptsdk.NewClient(ctx, options...)
		if opens.Add(1) == 1 && err == nil {
			held <- sdk
			<-released
		}
		return sdk, err
	})
	if err != nil {
		t.Fatalf("newClient() error = %v, want nil", err)
	}
	closeOnCleanup(t, client)

	var first *fliptsdk.Client
	select {
	case first = <-held:
	case <-time.After(5 * time.Second):
		t.Fatal("the first SDK client was never constructed")
	}
	if err := first.Err(); err == nil {
		t.Fatal("first.Err() = nil, want error: the first SDK client must start from a failed fetch")
	}
	mode.Store(rejecting)
	waitFor(t, 5*time.Second, 10*time.Millisecond, func() bool { return rejections.Load() > 0 })
	release()
	waitFor(t, 5*time.Second, 10*time.Millisecond, func() bool {
		statuses, _, _ := observer.snapshot()
		return opens.Load() > 1 || slices.Contains(statuses, featureflags.InitializationStatusReady)
	})
	requireNoMissingFlag := func(when string) {
		t.Helper()
		_, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
			FlagKey:  "other-flag",
			EntityID: "tadoku/prod",
		})
		if err == nil {
			t.Fatalf("client.EvaluateBoolean() error = nil, want error %s", when)
		}
		if errors.Is(err, featureflags.ErrFlagNotFound) {
			t.Fatalf("client.EvaluateBoolean() error = %v, want not %v %s", err, featureflags.ErrFlagNotFound, when)
		}
	}
	requireNoMissingFlag("after the failed start received a rejected update")

	attempts := opens.Load()
	waitFor(t, 5*time.Second, 10*time.Millisecond, func() bool { return opens.Load() > attempts+1 })
	requireNoMissingFlag("after an attempt fetched a snapshot its engine rejected")
	mode.Store(outage)
	attempts = opens.Load()
	waitFor(t, 5*time.Second, 10*time.Millisecond, func() bool { return opens.Load() > attempts+1 })
	requireNoMissingFlag("after a later attempt failed its initial fetch")

	mode.Store(serving)
	waitFor(t, 5*time.Second, 10*time.Millisecond, func() bool {
		result, err := client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
			FlagKey:  "fixture-flag",
			EntityID: "4c47b265-6987-4bc1-8933-006168a31793",
		})
		return err == nil && result.Enabled
	})
	_, err = client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
		FlagKey:  "other-flag",
		EntityID: "tadoku/prod",
	})
	if !errors.Is(err, featureflags.ErrFlagNotFound) {
		t.Errorf(
			"client.EvaluateBoolean() error = %v, want %v: a fetched snapshot without the flag reports it missing",
			err,
			featureflags.ErrFlagNotFound,
		)
	}
}

func TestClientKeepsItsDecisionWhenAnUpdateUsesAnotherNamespace(t *testing.T) {
	assertClientKeepsDecisionWhenUpdateFailsValidation(t, `{"namespace":{"key":"other"},"flags":[],"digest":"rev-2"}`)
}

func TestClientKeepsItsDecisionWhenAnUpdateHasNoDigest(t *testing.T) {
	assertClientKeepsDecisionWhenUpdateFailsValidation(t, `{"namespace":{"key":"default"},"flags":[]}`)
}

func TestClientKeepsItsDecisionWhenAnUpdateUsesAnotherNamespaceCase(t *testing.T) {
	assertClientKeepsDecisionWhenUpdateFailsValidation(
		t,
		`{"namespace":{"key":"other"},"NAMESPACE":{"key":"default"},"flags":[],"digest":"rev-2"}`,
	)
}

func assertClientKeepsDecisionWhenUpdateFailsValidation(t *testing.T, body string) {
	t.Helper()
	serialtest.Require(t, "a real Flipt SDK client")
	enabled := strings.NewReplacer(`"fixture-flag"`, `"other-flag"`, `"enabled": false`, `"enabled": true`).
		Replace(booleanSnapshot(nil))
	var replaced atomic.Bool
	var replacements atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		if replaced.Load() {
			replacements.Add(1)
			_, _ = response.Write([]byte(body))
			return
		}
		_, _ = response.Write([]byte(enabled))
	}))
	t.Cleanup(server.Close)
	client, err := New(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Second,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, &recordingObserver{})
	if err != nil {
		t.Fatalf("New() error = %v, want nil", err)
	}
	closeOnCleanup(t, client)
	evaluate := func() (featureflags.ProviderResult, error) {
		return client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
			FlagKey:  "other-flag",
			EntityID: "tadoku/prod",
		})
	}
	result, err := evaluate()
	if err != nil {
		t.Fatalf("evaluate() error = %v, want nil", err)
	}
	if !result.Enabled {
		t.Fatal("result.Enabled = false, want true")
	}

	replaced.Store(true)
	waitFor(t, 10*time.Second, 20*time.Millisecond, func() bool { return replacements.Load() >= 4 })
	result, err = evaluate()
	if err != nil {
		t.Fatalf("evaluate() error = %v, want nil: a rejected update replaced the evaluated snapshot", err)
	}
	if !result.Enabled {
		t.Error("result.Enabled = false, want true")
	}
	if !result.Stale {
		t.Error("result.Stale = false, want true")
	}

	replaced.Store(false)
	waitFor(t, 5*time.Second, 20*time.Millisecond, func() bool {
		result, err := evaluate()
		return err == nil && result.Enabled && !result.Stale
	})
}

func TestClientMarksItsDecisionStaleWhenTheEngineRejectsAnUpdate(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK client")
	enabled := strings.Replace(booleanSnapshot(nil), `"enabled": false`, `"enabled": true`, 1)
	rejected := strings.Replace(booleanSnapshot(nil), `"rollouts": []`, `"rollouts": {}`, 1)
	var replaced atomic.Bool
	var replacements atomic.Int32
	server := httptest.NewServer(http.HandlerFunc(func(response http.ResponseWriter, _ *http.Request) {
		if replaced.Load() {
			replacements.Add(1)
			_, _ = response.Write([]byte(rejected))
			return
		}
		_, _ = response.Write([]byte(enabled))
	}))
	t.Cleanup(server.Close)

	observer := &recordingObserver{}
	client, err := New(context.Background(), Config{
		URL:            server.URL,
		Environment:    "local",
		Namespace:      "default",
		UpdateInterval: time.Second,
		RequestTimeout: time.Second,
		StartupTimeout: sdkStartupTimeout,
	}, observer)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := client.Close(context.Background()); err != nil {
			t.Error(err)
		}
	})

	evaluate := func() (featureflags.ProviderResult, error) {
		return client.EvaluateBoolean(context.Background(), featureflags.EvaluationRequest{
			FlagKey:  "fixture-flag",
			EntityID: "4c47b265-6987-4bc1-8933-006168a31793",
		})
	}
	result, err := evaluate()
	if err != nil || !result.Enabled || result.Stale {
		t.Fatalf("initial result=%+v error=%v", result, err)
	}

	replaced.Store(true)
	deadline := time.Now().Add(10 * time.Second)
	for replacements.Load() < 3 && time.Now().Before(deadline) {
		time.Sleep(20 * time.Millisecond)
	}
	if replacements.Load() < 3 {
		t.Fatalf("rejected update served %d times", replacements.Load())
	}

	_, refreshesBefore, _ := observer.snapshot()
	result, err = evaluate()
	_, refreshesAfter, _ := observer.snapshot()

	if err != nil {
		t.Fatalf("evaluate after rejected update: %v", err)
	}
	if !result.Enabled {
		t.Errorf("rejected update replaced the last good decision: %+v", result)
	}
	if !result.Stale {
		t.Errorf("result after an engine-rejected update is not stale: %+v", result)
	}
	if refreshesAfter != refreshesBefore {
		t.Errorf("engine-rejected update recorded a refresh: before=%d after=%d", refreshesBefore, refreshesAfter)
	}
}
