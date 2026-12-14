package oauth

import (
	"context"
	"errors"
	"fmt"
	"strconv"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	valkeygo "github.com/valkey-io/valkey-go"
)

type Throttle struct {
	client  valkeygo.Client
	timeout time.Duration
}

func NewThrottle(client valkeygo.Client, timeout time.Duration) *Throttle {
	return &Throttle{client: client, timeout: timeout}
}

type budget struct {
	name   string
	limit  int64
	window time.Duration
}

var chargeBudgets = valkeygo.NewLuaScript(`
local result = {}
for i, key in ipairs(KEYS) do
	local count = redis.call('INCR', key)
	if count == 1 then redis.call('PEXPIRE', key, ARGV[i]) end
	result[2 * i - 1] = count
	result[2 * i] = redis.call('PTTL', key)
end
return result
`)

// charge counts one use against every budget and returns how long to wait when any is exhausted, or zero. Each budget
// is a fixed window that starts at its first use; chargeBudgets returns each count followed by the window's remaining
// milliseconds.
func (t *Throttle) charge(ctx context.Context, budgets ...budget) (time.Duration, error) {
	key, ok := tenant.FromContext(ctx)
	if !ok {
		return 0, errors.New("tenant is required for OAuth throttling")
	}

	keys := make([]string, 0, len(budgets))
	windows := make([]string, 0, len(budgets))
	for _, b := range budgets {
		keys = append(keys, "tenant:"+key.String()+":oauth:"+b.name)
		windows = append(windows, strconv.FormatInt(b.window.Milliseconds(), 10))
	}

	bounded, cancel := context.WithTimeout(ctx, t.timeout)
	defer cancel()

	result, err := chargeBudgets.Exec(bounded, t.client, keys, windows).AsIntSlice()
	if err == nil && len(result) != 2*len(budgets) {
		err = fmt.Errorf("charge script returned %d values for %d budgets", len(result), len(budgets))
	}
	if err != nil {
		return 0, errx.NewUnavailableError("OAuth rate limits unavailable", err)
	}

	var wait time.Duration
	for i, b := range budgets {
		if result[2*i] > b.limit {
			wait = max(wait, time.Duration(result[2*i+1])*time.Millisecond)
		}
	}
	return wait, nil
}
