package e2e_test

import (
	"context"
	"net/http"
	"testing"
	"time"

	"github.com/google/uuid"
	fliptclient "github.com/tadoku/tadoku/services/tadoku-api/infra/flipt"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/fliptmanagement"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testflipt"
)

var fixtureSegment = fliptmanagement.Segment{
	Key:         testflipt.SegmentKey,
	Name:        testflipt.SegmentName,
	Description: testflipt.SegmentDescription,
}

// fixtureFlagEnabled asks the Flipt fixture for its synthetic flag as the API's evaluator asks its provider, in the
// tenant ctx carries.
func fixtureFlagEnabled(t testing.TB, ctx context.Context, subject string) bool {
	t.Helper()
	result, err := flipt.EvaluateBoolean(ctx, featureflags.EvaluationRequest{
		FlagKey:  testflipt.FlagKey,
		EntityID: subject,
		Context:  map[string]string{"authenticated": "true"},
	})
	if err != nil {
		t.Fatal(err)
	}
	return result.Enabled
}

func TestFliptTenantIsolation(t *testing.T) {
	serialtest.Require(t, "the shared Flipt fixture")
	flipt.Reset()
	t.Cleanup(flipt.Reset)

	targets, err := fliptclient.NewTargets("local", "default", "test")
	if err != nil {
		t.Fatal(err)
	}
	management, err := fliptmanagement.NewClient(fliptmanagement.Config{
		URL: flipt.URL(), Targets: targets, HTTPClient: &http.Client{Timeout: time.Second},
	})
	if err != nil {
		t.Fatal(err)
	}
	testTenant, err := tenant.Parse("e2e/flipt-0123abcd")
	if err != nil {
		t.Fatal(err)
	}
	subject := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	cases := []struct {
		name           string
		change         bool
		key            tenant.Key
		enabled        bool
		wantProduction bool
		wantTest       bool
	}{
		{name: "initial", wantProduction: true},
		{name: "test_enabled", change: true, key: testTenant, enabled: true, wantProduction: true, wantTest: true},
		{name: "production_disabled", change: true, key: tenant.Production(), wantTest: true},
		{name: "test_disabled", change: true, key: testTenant},
	}
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			if test.change {
				ctx := tenant.WithKey(t.Context(), test.key)
				if _, err := management.SetNamedUserAccess(ctx, fixtureSegment, subject, test.enabled); err != nil {
					t.Fatal(err)
				}
			}

			production := fixtureFlagEnabled(t, tenant.WithKey(t.Context(), tenant.Production()), subject.String())
			branch := fixtureFlagEnabled(t, tenant.WithKey(t.Context(), testTenant), subject.String())
			if production != test.wantProduction || branch != test.wantTest {
				t.Errorf("enabled in production=%v test=%v, want %v and %v",
					production, branch, test.wantProduction, test.wantTest)
			}
		})
	}
}
