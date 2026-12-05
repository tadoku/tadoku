package flipt

import (
	"io"
	"net/http"
	"net/http/httptest"
	"slices"
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

type roundTripperFunc func(*http.Request) (*http.Response, error)

func (f roundTripperFunc) RoundTrip(request *http.Request) (*http.Response, error) {
	return f(request)
}

func TestObservedTransportTracksRefreshesAndBoundedFetchErrors(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK engine")
	observer := &recordingObserver{}
	statuses := []int{http.StatusOK, http.StatusNotModified, http.StatusServiceUnavailable}
	transport := &observedTransport{
		state: newProviderFetchState("default", observer),
		base: roundTripperFunc(func(_ *http.Request) (*http.Response, error) {
			status := statuses[0]
			statuses = statuses[1:]
			body := io.ReadCloser(http.NoBody)
			header := make(http.Header)
			if status == http.StatusOK {
				body = io.NopCloser(strings.NewReader(booleanSnapshot(nil)))
				header.Set("ETag", `"fixture"`)
			}
			return &http.Response{StatusCode: status, Body: body, Header: header}, nil
		}),
	}
	request := httptest.NewRequest(http.MethodGet, "http://flipt/snapshot", nil)

	_, err := transport.RoundTrip(request)
	if err != nil {
		t.Fatalf("transport.RoundTrip() error = %v, want nil", err)
	}
	transport.state.confirmPendingSnapshot()
	request.Header.Set("If-None-Match", `"fixture"`)
	_, err = transport.RoundTrip(request)
	if err != nil {
		t.Fatalf("transport.RoundTrip() error = %v, want nil", err)
	}
	_, err = transport.RoundTrip(request)
	if err != nil {
		t.Fatalf("transport.RoundTrip() error = %v, want nil", err)
	}

	_, refreshes, providerErrors := observer.snapshot()
	if refreshes != 2 {
		t.Errorf("refreshes = %v, want %v", refreshes, 2)
	}
	if want := []string{"fetch"}; !slices.Equal(providerErrors, want) {
		t.Errorf("providerErrors = %v, want %v", providerErrors, want)
	}
}

func TestObservedTransportRejectsOversizeSnapshotAndKeepsLastGood(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK engine")
	observer := &recordingObserver{}
	state := newProviderFetchState("default", observer)
	bodies := []string{
		booleanSnapshot(nil),
		strings.Repeat("x", maxSnapshotBytes+1),
		booleanSnapshot(nil),
	}
	etags := []string{`"good"`, `"oversize"`, `"recovered"`}
	transport := &observedTransport{
		state: state,
		base: roundTripperFunc(func(_ *http.Request) (*http.Response, error) {
			body := bodies[0]
			bodies = bodies[1:]
			etag := etags[0]
			etags = etags[1:]
			header := make(http.Header)
			header.Set("ETag", etag)
			return &http.Response{
				StatusCode: http.StatusOK,
				Body:       io.NopCloser(strings.NewReader(body)),
				Header:     header,
			}, nil
		}),
	}
	request := httptest.NewRequest(http.MethodGet, "http://flipt/snapshot", nil)

	response, err := transport.RoundTrip(request)
	if err != nil {
		t.Fatalf("transport.RoundTrip() error = %v, want nil", err)
	}
	if response == nil {
		t.Fatal("response = nil, want non-nil")
	}
	state.confirmPendingSnapshot()
	_, refreshes, providerErrors := observer.snapshot()
	if refreshes != 1 {
		t.Errorf("refreshes = %v, want %v", refreshes, 1)
	}
	if len(providerErrors) != 0 {
		t.Errorf("len(providerErrors) = %d, want 0", len(providerErrors))
	}
	if state.isStale(false) {
		t.Error("state.isStale(false) = true, want false")
	}

	_, err = transport.RoundTrip(request)
	if err == nil {
		t.Fatal("transport.RoundTrip() error = nil, want error")
	}
	if got := err.Error(); !strings.Contains(got, "exceeds") {
		t.Errorf("err.Error() = %q, want containing %q", got, "exceeds")
	}
	_, refreshes, providerErrors = observer.snapshot()
	if refreshes != 1 {
		t.Errorf("refreshes = %v, want %v", refreshes, 1)
	}
	if want := []string{"fetch"}; !slices.Equal(providerErrors, want) {
		t.Errorf("providerErrors = %v, want %v", providerErrors, want)
	}
	if !state.isStale(false) {
		t.Error("state.isStale(false) = false, want true")
	}

	response, err = transport.RoundTrip(request)
	if err != nil {
		t.Fatalf("transport.RoundTrip() error = %v, want nil", err)
	}
	if response == nil {
		t.Fatal("response = nil, want non-nil")
	}
	state.confirmPendingSnapshot()
	_, refreshes, providerErrors = observer.snapshot()
	if refreshes != 2 {
		t.Errorf("refreshes = %v, want %v", refreshes, 2)
	}
	if want := []string{"fetch"}; !slices.Equal(providerErrors, want) {
		t.Errorf("providerErrors = %v, want %v", providerErrors, want)
	}
	if state.isStale(false) {
		t.Error("state.isStale(false) = true, want false")
	}
}

func TestObservedTransportConfirmsRecoveredSnapshotOnMatchingNotModified(t *testing.T) {
	serialtest.Require(t, "a real Flipt SDK engine")
	observer := &recordingObserver{}
	statuses := []int{http.StatusOK, http.StatusNotModified, http.StatusNotModified}
	state := newProviderFetchState("default", observer)
	transport := &observedTransport{
		state: state,
		base: roundTripperFunc(func(_ *http.Request) (*http.Response, error) {
			status := statuses[0]
			statuses = statuses[1:]
			body := io.ReadCloser(http.NoBody)
			header := make(http.Header)
			if status == http.StatusOK {
				body = io.NopCloser(strings.NewReader(booleanSnapshot(nil)))
				header.Set("ETag", `"recovered"`)
			}
			return &http.Response{StatusCode: status, Body: body, Header: header}, nil
		}),
	}
	request := httptest.NewRequest(http.MethodGet, "http://flipt/snapshot", nil)

	_, err := transport.RoundTrip(request)
	if err != nil {
		t.Fatalf("transport.RoundTrip() error = %v, want nil", err)
	}
	request.Header.Set("If-None-Match", `"recovered"`)
	_, err = transport.RoundTrip(request)
	if err != nil {
		t.Fatalf("transport.RoundTrip() error = %v, want nil", err)
	}
	_, err = transport.RoundTrip(request)
	if err != nil {
		t.Fatalf("transport.RoundTrip() error = %v, want nil", err)
	}

	_, refreshes, providerErrors := observer.snapshot()
	if refreshes != 2 {
		t.Errorf("refreshes = %v, want %v", refreshes, 2)
	}
	if len(providerErrors) != 0 {
		t.Errorf("len(providerErrors) = %d, want 0", len(providerErrors))
	}
	if state.isStale(false) {
		t.Error("state.isStale(false) = true, want false")
	}
}

func TestFetchStateRejectsMismatchedPendingETagWithoutReplacingConfirmedSnapshot(t *testing.T) {
	observer := &recordingObserver{}
	state := newProviderFetchState("default", observer)
	state.snapshotReceived(`"v1"`)
	state.confirmPendingSnapshot()
	state.snapshotReceived(`"v2"`)

	state.snapshotNotModified(`"v1"`)

	_, refreshes, providerErrors := observer.snapshot()
	if refreshes != 1 {
		t.Errorf("refreshes = %v, want %v", refreshes, 1)
	}
	if want := []string{"fetch"}; !slices.Equal(providerErrors, want) {
		t.Errorf("providerErrors = %v, want %v", providerErrors, want)
	}
	if !state.isStale(false) {
		t.Error("state.isStale(false) = false, want true")
	}

	state.snapshotNotModified(`"v1"`)

	_, refreshes, providerErrors = observer.snapshot()
	if refreshes != 2 {
		t.Errorf("refreshes = %v, want %v", refreshes, 2)
	}
	if want := []string{"fetch"}; !slices.Equal(providerErrors, want) {
		t.Errorf("providerErrors = %v, want %v", providerErrors, want)
	}
	if state.isStale(false) {
		t.Error("state.isStale(false) = true, want false")
	}

	state.snapshotNotModified("")

	_, refreshes, providerErrors = observer.snapshot()
	if refreshes != 2 {
		t.Errorf("refreshes = %v, want %v", refreshes, 2)
	}
	if want := []string{"fetch", "fetch"}; !slices.Equal(providerErrors, want) {
		t.Errorf("providerErrors = %v, want %v", providerErrors, want)
	}
	if !state.isStale(false) {
		t.Error("state.isStale(false) = false, want true")
	}
}
