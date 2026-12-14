package e2e_test

import (
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	valkeygo "github.com/valkey-io/valkey-go"
)

// routerOption replaces a dependency endpoint the fixtures normally supply.
type routerOption func(*routerEndpoints)

type routerEndpoints struct {
	jwks           string
	production     *bool
	permissions    *pgxpool.Pool
	identityValkey valkeygo.Client
	avatarValkey   valkeygo.Client
	featureFlags   featureflags.BooleanProvider
}

// withFeatureFlags evaluates flags with provider instead of the Flipt fixture, which knows only its synthetic flag.
func withFeatureFlags(provider featureflags.BooleanProvider) routerOption {
	return func(endpoints *routerEndpoints) { endpoints.featureFlags = provider }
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
