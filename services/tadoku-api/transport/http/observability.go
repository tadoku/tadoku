package http

import (
	"context"
	"fmt"
	"log/slog"
	stdhttp "net/http"
	"strconv"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

const correlationHeader = "X-Request-Id"

type observedTenantKey struct{}

type requestTenant struct {
	key tenant.Key
}

func newRequestDuration(registerer prometheus.Registerer) (*prometheus.HistogramVec, error) {
	duration := prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "tadoku_api_proxy_request_duration_seconds",
		Help: "Duration of requests handled by Tadoku API.",
		Buckets: []float64{
			0.001,
			0.0025,
			0.005,
			0.0075,
			0.01,
			0.015,
			0.02,
			0.03,
			0.04,
			0.05,
			0.075,
			0.1,
			0.15,
			0.2,
			0.25,
			0.35,
			0.5,
			0.75,
			1,
			2.5,
			5,
			10,
		},
	}, []string{"route", "upstream", "mode", "status", "tenant_kind"})
	if err := registerer.Register(duration); err != nil {
		return nil, fmt.Errorf("register request metrics: %w", err)
	}
	return duration, nil
}

func observe(
	routeLabel func(*stdhttp.Request) string,
	timeout time.Duration,
	next stdhttp.Handler,
	duration *prometheus.HistogramVec,
	logger *slog.Logger,
) stdhttp.Handler {
	return stdhttp.HandlerFunc(func(response stdhttp.ResponseWriter, request *stdhttp.Request) {
		started := time.Now()
		ctx, cancel := context.WithTimeout(request.Context(), timeout)
		defer cancel()

		observedTenant := &requestTenant{}
		ctx = context.WithValue(ctx, observedTenantKey{}, observedTenant)
		request = request.WithContext(withCorrelationID(ctx, request.Header.Get(correlationHeader)))
		request.Header.Set(correlationHeader, correlationID(request))
		recorder := &statusRecorder{ResponseWriter: response}
		next.ServeHTTP(recorder, request)

		status := recorder.status
		if status == 0 {
			status = stdhttp.StatusOK
		}
		elapsed := time.Since(started)
		route := routeLabel(request)
		ctx = tenant.WithKey(request.Context(), observedTenant.key)
		completionLogger := logger
		if _, known := tenant.FromContext(ctx); !known {
			completionLogger = logger.With("tenant", "unknown")
		}
		duration.WithLabelValues(
			route,
			"",
			"native",
			strconv.Itoa(status),
			tenant.MetricKind(ctx),
		).Observe(elapsed.Seconds())
		completionLogger.InfoContext(ctx, "request completed",
			"correlation_id", correlationID(request),
			"method", request.Method,
			"route", route,
			"upstream", "",
			"mode", "native",
			"status", status,
			"latency", elapsed,
		)
	})
}

func patternRouteLabel(request *stdhttp.Request) string {
	if request.Pattern == "" {
		return "unmatched"
	}
	return request.Pattern
}

type statusRecorder struct {
	stdhttp.ResponseWriter
	status int
}

func (r *statusRecorder) WriteHeader(status int) {
	if r.status != 0 {
		return
	}
	if status >= 100 && status < 200 && status != stdhttp.StatusSwitchingProtocols {
		r.ResponseWriter.WriteHeader(status)
		return
	}
	r.ResponseWriter.WriteHeader(status)
	r.status = status
}

func (r *statusRecorder) Write(body []byte) (int, error) {
	if r.status == 0 {
		r.WriteHeader(stdhttp.StatusOK)
	}
	return r.ResponseWriter.Write(body)
}

func (r *statusRecorder) Unwrap() stdhttp.ResponseWriter { return r.ResponseWriter }

func (r *statusRecorder) FlushError() error {
	if r.status == 0 {
		r.status = stdhttp.StatusOK
	}
	return stdhttp.NewResponseController(r.ResponseWriter).Flush()
}

type correlationIDKey struct{}

func withCorrelationID(ctx context.Context, id string) context.Context {
	if id == "" {
		id = uuidx.NewV7(ctx).String()
	}
	return context.WithValue(ctx, correlationIDKey{}, id)
}

func correlationID(request *stdhttp.Request) string {
	id, _ := request.Context().Value(correlationIDKey{}).(string)
	return id
}
