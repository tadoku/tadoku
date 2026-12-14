package oauth

import (
	"context"
	"fmt"
	"strconv"
	"time"

	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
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
for i, key in ipairs(KEYS) do
	local count = redis.call('INCR', key)
	local ttl = redis.call('PTTL', key)
	if ttl < 0 then
		redis.call('PEXPIRE', key, ARGV[i])
		ttl = tonumber(ARGV[i])
	end
	if count > tonumber(ARGV[#KEYS + i]) then return {i, ttl} end
end
return {0, 0}
`)

// charge counts one use against each budget in order and stops at the first one exhausted, so a request refused by a
// narrow budget never spends a wider, shared one. It returns whether a budget refused the request and how long until
// that budget's fixed window, which starts at its first use, ends. A counter that lost its expiry gets its window back.
func (t *Throttle) charge(ctx context.Context, budgets ...budget) (bool, time.Duration, error) {
	if t == nil || t.client == nil {
		return false, 0, errx.NewUnavailableError("OAuth rate limits unavailable", nil)
	}
	key, ok := tenant.FromContext(ctx)
	if !ok {
		return false, 0, errx.NewUnavailableError("tenant is required for OAuth throttling", postgres.ErrNoTenant)
	}

	keys := make([]string, 0, len(budgets))
	args := make([]string, 0, 2*len(budgets))
	for _, b := range budgets {
		keys = append(keys, "tenant:"+key.String()+":oauth:"+b.name)
		args = append(args, strconv.FormatInt(b.window.Milliseconds(), 10))
	}
	for _, b := range budgets {
		args = append(args, strconv.FormatInt(b.limit, 10))
	}

	bounded, cancel := context.WithTimeout(ctx, t.timeout)
	defer cancel()

	result, err := chargeBudgets.Exec(bounded, t.client, keys, args).AsIntSlice()
	if err == nil && (len(result) != 2 || result[0] < 0 || result[0] > int64(len(budgets))) {
		err = fmt.Errorf("charge script returned %v for %d budgets", result, len(budgets))
	}
	if err != nil {
		return false, 0, errx.NewUnavailableError("OAuth rate limits unavailable", err)
	}
	if result[0] == 0 {
		return false, 0, nil
	}
	return true, max(time.Duration(result[1])*time.Millisecond, time.Millisecond), nil
}
