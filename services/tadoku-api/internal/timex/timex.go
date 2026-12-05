package timex

import (
	"context"
	"sync/atomic"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
)

var fixedTime atomic.Pointer[time.Time]

// Now returns business time: the clock attached to ctx with WithClock, else an active TheWorld instant, else the real
// UTC time at microsecond precision.
func Now(ctx context.Context) time.Time {
	if clock, ok := contextClock(ctx); ok {
		return clock.Now()
	}
	if fixed := fixedTime.Load(); fixed != nil {
		return *fixed
	}
	return time.Now().UTC().Truncate(time.Microsecond)
}

// TheWorld changes time process-wide for contexts without a clock, so it fails t when t or a parent runs in parallel;
// all participating goroutines must finish before fn returns.
// Use real time for timeouts, deadlines, tickers, sleeping and elapsed measurements.
func TheWorld(t serialtest.T, instant time.Time, fn func()) {
	t.Helper()
	serialtest.Require(t, "timex.TheWorld")
	fixed := instant.UTC()
	if !fixedTime.CompareAndSwap(nil, &fixed) {
		panic("timex.TheWorld: override already active")
	}
	defer fixedTime.Store(nil)
	fn()
}

// Advance moves the time an active TheWorld scope fixes, so a test can let business time pass while a request is in
// flight. It panics outside a scope.
func Advance(d time.Duration) {
	for {
		fixed := fixedTime.Load()
		if fixed == nil {
			panic("timex.Advance: no override active")
		}

		next := fixed.Add(d)
		if fixedTime.CompareAndSwap(fixed, &next) {
			return
		}
	}
}
