package e2e_test

import (
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	valkeygo "github.com/valkey-io/valkey-go"
)

// routerOption replaces a dependency endpoint the fixtures normally supply.
type routerOption func(*routerEndpoints)

type routerEndpoints struct {
	registry       *prometheus.Registry
	jwks           string
	production     *bool
	permissions    *pgxpool.Pool
	identityValkey valkeygo.Client
	avatarValkey   valkeygo.Client
	valkeyTimeout  time.Duration
}

func withIdentityValkey(client valkeygo.Client) routerOption {
	return func(endpoints *routerEndpoints) { endpoints.identityValkey = client }
}

// withCacheValkey serves the identity admission store and the avatar cache from client.
func withCacheValkey(client valkeygo.Client) routerOption {
	return func(endpoints *routerEndpoints) { endpoints.identityValkey, endpoints.avatarValkey = client, client }
}

// withPermissionsPool serves permission checks from pool instead of the router's database pool.
func withPermissionsPool(pool *pgxpool.Pool) routerOption {
	return func(endpoints *routerEndpoints) { endpoints.permissions = pool }
}
