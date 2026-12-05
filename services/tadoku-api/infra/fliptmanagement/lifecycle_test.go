package fliptmanagement_test

import (
	"errors"
	"net/http"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/flipt"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/fliptmanagement"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testflipt"
)

func TestTestNamespaceLifecyclePreservesExistingResources(t *testing.T) {
	fixture := testflipt.New()
	t.Cleanup(fixture.Close)
	targets, err := flipt.NewTargets("local", "default", "test")
	if err != nil {
		t.Fatal(err)
	}
	client, err := fliptmanagement.NewClient(fliptmanagement.Config{
		URL: fixture.URL(), Targets: targets, HTTPClient: &http.Client{Timeout: time.Second},
	})
	if err != nil {
		t.Fatal(err)
	}
	key, err := tenant.ParseTestTenant("e2e/lifecycle-0123abcd")
	if err != nil {
		t.Fatal(err)
	}
	resources, err := fliptmanagement.ParseFeatures(strings.NewReader(lifecycleSeed))
	if err != nil {
		t.Fatal(err)
	}

	if err := client.ProvisionTestNamespace(t.Context(), key, resources); err != nil {
		t.Fatal(err)
	}
	user := uuid.MustParse("22222222-2222-4222-8222-222222222222")
	spec := fliptmanagement.Segment{
		Key:         "fixture-flag-access",
		Name:        "Fixture flag access",
		Description: "Synthetic fixture account IDs.",
	}
	_, err = client.SetNamedUserAccess(tenant.WithKey(t.Context(), key.Key()), spec, user, true)
	if err != nil {
		t.Fatal(err)
	}
	resources, err = fliptmanagement.ParseFeatures(strings.NewReader(lifecycleSeed + `
flags:
- key: added-flag
  type: BOOLEAN_FLAG_TYPE
  enabled: false
`))
	if err != nil {
		t.Fatal(err)
	}
	if err := client.ProvisionTestNamespace(t.Context(), key, resources); err != nil {
		t.Fatal(err)
	}
	state, err := client.GetNamedUserAccess(tenant.WithKey(t.Context(), key.Key()), spec, user)
	if err != nil || !state.Enabled {
		t.Fatalf("existing grant overwritten: state=%+v error=%v", state, err)
	}
	counts := fixture.CreateCounts(key.Key())
	if counts.Namespace != 1 || counts.Resources != 2 || fixture.ResourceCount(key.Key()) != 2 {
		t.Fatalf("idempotent creates: %+v resources=%d", counts, fixture.ResourceCount(key.Key()))
	}
	canonical := tenant.Production()
	if !fixture.Exists(canonical) {
		t.Fatal("canonical namespace removed during provisioning")
	}

	fixture.SetUnavailable(true)
	if err := client.DeleteTestNamespace(t.Context(), key); !errors.Is(err, fliptmanagement.ErrUnavailable) {
		t.Fatalf("provider failure not propagated: %v", err)
	}
	if !fixture.Exists(key.Key()) {
		t.Fatal("failed delete removed fixture state")
	}
	fixture.SetUnavailable(false)
	if err := client.DeleteTestNamespace(t.Context(), key); err != nil {
		t.Fatal(err)
	}
	if err := client.DeleteTestNamespace(t.Context(), key); err != nil {
		t.Fatal(err)
	}
	if fixture.Exists(key.Key()) || !fixture.Exists(canonical) {
		t.Fatal("teardown did not isolate its namespace")
	}
}

func TestTestNamespaceLifecycleRejectsZeroKeyWithoutRequests(t *testing.T) {
	fixture := testflipt.New()
	t.Cleanup(fixture.Close)
	targets, _ := flipt.NewTargets("local", "default", "test")
	client, err := fliptmanagement.NewClient(fliptmanagement.Config{
		URL: fixture.URL(), Targets: targets, HTTPClient: &http.Client{Timeout: time.Second},
	})
	if err != nil {
		t.Fatal(err)
	}

	if err := client.ProvisionTestNamespace(t.Context(), tenant.TestKey{}, nil); err == nil {
		t.Fatal("zero test key provisioned")
	}
	if err := client.DeleteTestNamespace(t.Context(), tenant.TestKey{}); err == nil {
		t.Fatal("zero test key deleted")
	}
	if fixture.RequestCount() != 0 {
		t.Fatalf("invalid key reached provider %d times", fixture.RequestCount())
	}
}

func TestTestNamespaceProvisioningLeavesCanonicalPolicyAlone(t *testing.T) {
	fixture := testflipt.New()
	t.Cleanup(fixture.Close)
	targets, err := flipt.NewTargets("local", "default", "test")
	if err != nil {
		t.Fatal(err)
	}
	client, err := fliptmanagement.NewClient(fliptmanagement.Config{
		URL: fixture.URL(), Targets: targets, HTTPClient: &http.Client{Timeout: time.Second},
	})
	if err != nil {
		t.Fatal(err)
	}
	key, err := tenant.ParseTestTenant("e2e/canonical-0123abcd")
	if err != nil {
		t.Fatal(err)
	}
	resources, err := fliptmanagement.ParseFeatures(strings.NewReader(`version: "1.6"
namespace: {key: default}
segments:
- key: release-webv3-access
  name: Webv3 access
  description: Synthetic fixture account IDs.
  match_type: ALL_MATCH_TYPE
  constraints:
  - type: ENTITY_ID_COMPARISON_TYPE
    property: entityId
    operator: isoneof
    value: []
`))
	if err != nil {
		t.Fatal(err)
	}
	spec := fliptmanagement.Segment{
		Key:         "release-webv3-access",
		Name:        "Webv3 access",
		Description: "Synthetic fixture account IDs.",
	}
	member := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	production := tenant.WithKey(t.Context(), tenant.Production())
	before, err := client.GetNamedUserAccess(production, spec, member)
	if err != nil || !before.Enabled {
		t.Fatalf("canonical fixture state=%+v error=%v, want the member enabled", before, err)
	}

	if err := client.ProvisionTestNamespace(t.Context(), key, resources); err != nil {
		t.Fatal(err)
	}
	branch, err := client.GetNamedUserAccess(tenant.WithKey(t.Context(), key.Key()), spec, member)
	if err != nil || branch.Enabled {
		t.Fatalf("branch state=%+v error=%v, want the canonical member not copied", branch, err)
	}
	if err := client.DeleteTestNamespace(t.Context(), key); err != nil {
		t.Fatal(err)
	}

	after, err := client.GetNamedUserAccess(production, spec, member)
	if err != nil || after != before {
		t.Fatalf("canonical state after provisioning and teardown=%+v error=%v, want %+v", after, err, before)
	}
	if counts := fixture.CreateCounts(tenant.Production()); counts != (testflipt.CreateCounts{}) {
		t.Fatalf("canonical creates=%+v, want none", counts)
	}
}

const lifecycleSeed = `version: "1.6"
namespace: {key: default}
segments:
- key: fixture-flag-access
  name: Fixture flag access
  description: Synthetic fixture account IDs.
  match_type: ALL_MATCH_TYPE
  constraints:
  - type: ENTITY_ID_COMPARISON_TYPE
    property: entityId
    operator: isoneof
    value: []
`
