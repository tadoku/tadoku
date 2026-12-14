package valkey

import (
	"context"
	"maps"
	"testing"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testvalkey"
)

func TestInstrumentObservesEveryCommandOnceByName(t *testing.T) {
	rawURL, err := testvalkey.URL()
	if err != nil {
		t.Fatal(err)
	}
	opened, err := Open(t.Context(), rawURL, 5*time.Second)
	if err != nil {
		t.Fatalf("open Valkey: %v", err)
	}
	t.Cleanup(opened.Close)
	registry := prometheus.NewRegistry()
	client := Instrument(opened, registry)
	key := "tadoku-api-test:" + randomID(t)
	t.Cleanup(func() {
		ctx, cancel := context.WithTimeout(context.Background(), time.Second)
		defer cancel()
		_ = opened.Do(ctx, opened.B().Del().Key(key).Build()).Error()
	})

	if err := client.Do(t.Context(), client.B().Set().Key(key).Value("value").Build()).Error(); err != nil {
		t.Fatalf("SET: %v", err)
	}
	if err := client.Do(t.Context(), client.B().Incr().Key(key).Build()).Error(); err == nil {
		t.Fatal("INCR of a non-integer succeeded")
	}
	if err := client.DoCache(t.Context(), client.B().Get().Key(key).Cache(), time.Minute).Error(); err != nil {
		t.Fatalf("cached GET: %v", err)
	}
	for _, result := range client.DoMulti(
		t.Context(),
		client.B().Get().Key(key).Build(),
		client.B().Unlink().Key(key).Build(),
	) {
		if err := result.Error(); err != nil {
			t.Fatalf("pipelined command: %v", err)
		}
	}

	want := map[string]uint64{
		"set":  1,
		"incr": 1,
		"get":  2,
	}
	if got := observedCommands(t, registry); !maps.Equal(got, want) {
		t.Errorf("observed commands = %v, want %v", got, want)
	}
}

func observedCommands(t *testing.T, registry *prometheus.Registry) map[string]uint64 {
	t.Helper()
	families, err := registry.Gather()
	if err != nil {
		t.Fatal(err)
	}

	observed := map[string]uint64{}
	for _, family := range families {
		if family.GetName() != "tadoku_api_valkey_command_duration_seconds" {
			continue
		}
		for _, metric := range family.GetMetric() {
			for _, pair := range metric.GetLabel() {
				if pair.GetName() == "command" {
					observed[pair.GetValue()] = metric.GetHistogram().GetSampleCount()
				}
			}
		}
	}
	return observed
}
