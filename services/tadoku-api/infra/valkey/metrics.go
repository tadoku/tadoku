package valkey

import (
	"context"
	"strings"
	"time"

	"github.com/prometheus/client_golang/prometheus"
	valkeygo "github.com/valkey-io/valkey-go"
)

type instrumentedClient struct {
	valkeygo.Client
	duration *prometheus.HistogramVec
}

// Instrument registers tadoku_api_valkey_command_duration_seconds with registerer and panics if it is already
// registered. Only Do, DoMulti, DoCache and DoMultiCache are observed; dedicated connections, streams and Receive are
// not.
func Instrument(client valkeygo.Client, registerer prometheus.Registerer) valkeygo.Client {
	duration := prometheus.NewHistogramVec(prometheus.HistogramOpts{
		Name: "tadoku_api_valkey_command_duration_seconds",
		Help: "Client-side duration of Valkey commands; a pipeline is one observation named by its first command.",
		Buckets: []float64{
			0.0005,
			0.001,
			0.0025,
			0.005,
			0.0075,
			0.01,
			0.015,
			0.025,
			0.05,
			0.1,
			0.25,
			0.5,
			1,
		},
	}, []string{"command"})
	registerer.MustRegister(duration)

	return &instrumentedClient{
		Client:   client,
		duration: duration,
	}
}

func (c *instrumentedClient) Do(ctx context.Context, cmd valkeygo.Completed) valkeygo.ValkeyResult {
	defer c.time(cmd.Commands())()
	return c.Client.Do(ctx, cmd)
}

func (c *instrumentedClient) DoMulti(ctx context.Context, multi ...valkeygo.Completed) []valkeygo.ValkeyResult {
	if len(multi) > 0 {
		defer c.time(multi[0].Commands())()
	}
	return c.Client.DoMulti(ctx, multi...)
}

func (c *instrumentedClient) DoCache(
	ctx context.Context,
	cmd valkeygo.Cacheable,
	ttl time.Duration,
) valkeygo.ValkeyResult {
	defer c.time(cmd.Commands())()
	return c.Client.DoCache(ctx, cmd, ttl)
}

func (c *instrumentedClient) DoMultiCache(ctx context.Context, multi ...valkeygo.CacheableTTL) []valkeygo.ValkeyResult {
	if len(multi) > 0 {
		defer c.time(multi[0].Cmd.Commands())()
	}
	return c.Client.DoMultiCache(ctx, multi...)
}

// time reads the command name before the client recycles the command.
func (c *instrumentedClient) time(command []string) func() {
	observer := c.duration.WithLabelValues(strings.ToLower(command[0]))
	started := time.Now()
	return func() { observer.Observe(time.Since(started).Seconds()) }
}
