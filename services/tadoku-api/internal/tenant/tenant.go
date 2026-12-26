package tenant

import (
	"context"
	"fmt"
	"regexp"
	"slices"
)

var keyPattern = regexp.MustCompile(`^[a-z0-9][a-z0-9-]{0,55}/[a-z0-9][a-z0-9-]{0,55}$`)

// Obtain keys through Parse or Production; the zero value is not a tenant.
type Key struct {
	value string
}

func Parse(raw string) (Key, error) {
	if !keyPattern.MatchString(raw) {
		return Key{}, fmt.Errorf("tenant key must contain two lowercase name/id segments of at most 56 bytes each")
	}
	return Key{value: raw}, nil
}

func Production() Key {
	return Key{value: "tadoku/prod"}
}

func (key Key) String() string {
	return key.value
}

type contextKey struct{}

func WithKey(ctx context.Context, key Key) context.Context {
	return context.WithValue(ctx, contextKey{}, key)
}

func FromContext(ctx context.Context) (Key, bool) {
	key, ok := ctx.Value(contextKey{}).(Key)
	return key, ok && key.value != ""
}

func MetricKind(ctx context.Context) string {
	key, ok := FromContext(ctx)
	if !ok {
		return "unknown"
	}
	if key == Production() {
		return "production"
	}
	return "test"
}

type Deployment struct {
	keys []Key
}

func ParseDeployment(raw string) (Deployment, error) {
	if raw == "" {
		return Deployment{}, nil
	}

	// This reserved mode is not a tenant key. Never accept an arbitrary
	// list from the environment or widen the test tenant lifecycle guard.
	if raw == "webv3-gate" {
		var keys []Key
		for slot := 1; slot <= 6; slot++ {
			key, err := ParseTestTenant(fmt.Sprintf("tadoku/webv3-gate-%08d", slot))
			if err != nil {
				return Deployment{}, err
			}
			keys = append(keys, key.Key())
		}
		return Deployment{keys: keys}, nil
	}
	key, err := Parse(raw)
	if err != nil {
		return Deployment{}, err
	}
	if key == Production() {
		return Deployment{}, fmt.Errorf("production tenant cannot scope a branch deployment")
	}
	return Deployment{keys: []Key{key}}, nil
}

func (deployment Deployment) Serves(key Key) bool {
	return key.value != "" && (len(deployment.keys) == 0 || slices.Contains(deployment.keys, key))
}

func (deployment Deployment) IsGate() bool { return len(deployment.keys) > 1 }

// Keys returns the explicitly scoped tenants. The base has none.
func (deployment Deployment) Keys() []Key { return slices.Clone(deployment.keys) }
