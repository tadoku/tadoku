package spec_test

import (
	"context"
	"net/http"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/tools/bazel"
	"github.com/getkin/kin-openapi/openapi3"
)

func TestMergedContractIsValidOpenAPI(t *testing.T) {
	path, err := bazel.Runfile("services/tadoku-api/spec/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	contract, err := openapi3.NewLoader().LoadFromFile(path)
	if err != nil {
		t.Fatal(err)
	}
	if err := contract.Validate(context.Background()); err != nil {
		t.Fatal(err)
	}
}

// TestFeatureFlagOperationsAreReadOnly keeps flag targeting in the Flipt operator interface: Tadoku API may only read
// flag decisions.
func TestFeatureFlagOperationsAreReadOnly(t *testing.T) {
	path, err := bazel.Runfile("services/tadoku-api/spec/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	contract, err := openapi3.NewLoader().LoadFromFile(path)
	if err != nil {
		t.Fatal(err)
	}
	for route, item := range contract.Paths.Map() {
		if !strings.Contains(strings.ToLower(route), "flag") {
			continue
		}
		for method, operation := range item.Operations() {
			if method != http.MethodGet && method != http.MethodHead {
				t.Errorf(
					"%s %s (%s) manages feature flags; change targeting in the Flipt operator interface",
					method,
					route,
					operation.OperationID,
				)
			}
		}
	}
}
