package featureflags

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/promhttp"
)

func TestMetricsExposeOnlyBoundedLabelsAndConfigAge(t *testing.T) {
	now := time.Date(2026, 8, 23, 12, 0, 0, 0, time.UTC)
	registry := prometheus.NewRegistry()
	metrics := NewMetrics(registry)
	metrics.now = func() time.Time { return now }
	metrics.ObserveInitialization(InitializationStatusFallback)
	metrics.ObserveConfigRefresh()
	now = now.Add(25 * time.Second)
	metrics.ObserveEvaluation(Observation{
		Flag:     syntheticFlag,
		Enabled:  false,
		Reason:   EvaluationReasonProviderError,
		Source:   EvaluationSourceDefault,
		Duration: 4 * time.Millisecond,
		Err:      true,
	})
	metrics.ObserveEvaluation(Observation{
		Flag:    syntheticFlag,
		Reason:  EvaluationReason("sensitive@example.com"),
		Source:  EvaluationSource("user-4c47b265"),
		Enabled: true,
	})

	recorder := httptest.NewRecorder()
	promhttp.HandlerFor(registry, promhttp.HandlerOpts{}).ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/metrics", nil))
	body := recorder.Body.String()

	for _, want := range []string{
		`tadoku_feature_flag_provider_initializations_total{status="fallback"} 1`,
		`tadoku_feature_flag_config_age_seconds 25`,
		`tadoku_feature_flag_evaluations_total{enabled="false",flag_key="synthetic-flag",` +
			`reason="provider_error",source="safe_default"} 1`,
		`tadoku_feature_flag_errors_total{kind="provider_error",operation="evaluation"} 1`,
		`tadoku_feature_flag_evaluations_total{enabled="true",flag_key="synthetic-flag",` +
			`reason="other",source="safe_default"} 1`,
	} {
		if !strings.Contains(body, want) {
			t.Errorf("body = %q, want containing %q", body, want)
		}
	}
	if got := strings.Count(body, "tadoku_feature_flag_evaluations_total{"); got != 2 {
		t.Errorf("strings.Count(body, \"tadoku_feature_flag_evaluations_total{\") = %v, want %v", got, 2)
	}
	for _, unwanted := range []string{"entity", "user_id", "Sensitive Name", "sensitive@example.com", "user-4c47b265"} {
		if strings.Contains(body, unwanted) {
			t.Errorf("body = %q, want not containing %q", body, unwanted)
		}
	}
}

func TestMetricsUseSentinelAgeBeforeAnySuccessfulFetch(t *testing.T) {
	registry := prometheus.NewRegistry()
	NewMetrics(registry)
	recorder := httptest.NewRecorder()
	promhttp.HandlerFor(registry, promhttp.HandlerOpts{}).ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/metrics", nil))

	if got := recorder.Body.String(); !strings.Contains(got, `tadoku_feature_flag_config_age_seconds -1`) {
		t.Errorf("recorder.Body.String() = %q, want containing %q", got, `tadoku_feature_flag_config_age_seconds -1`)
	}
}
