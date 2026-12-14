package spec_test

import (
	"context"
	"maps"
	"net/http"
	"slices"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/tools/bazel"
	"github.com/getkin/kin-openapi/openapi3"
)

const (
	v1Contract       = "services/tadoku-api/spec/v1/openapi.yaml"
	oauthContract    = "services/tadoku-api/spec/oauth/openapi.yaml"
	v1SecurityScheme = "tadokuOAuth"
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

func TestPublicContractsAreValidOpenAPI(t *testing.T) {
	t.Parallel()

	for _, runfile := range []string{v1Contract, oauthContract} {
		t.Run(runfile, func(t *testing.T) {
			t.Parallel()

			contract := loadContract(t, runfile)

			if err := contract.Validate(context.Background()); err != nil {
				t.Fatal(err)
			}
		})
	}
}

func TestV1OperationsRequireATokenWithVocabularyScopes(t *testing.T) {
	t.Parallel()

	contract := loadContract(t, v1Contract)
	vocabulary := contract.Components.SecuritySchemes[v1SecurityScheme].Value.Flows.AuthorizationCode.Scopes

	for route, item := range contract.Paths.Map() {
		for method, operation := range item.Operations() {
			if operation.Security == nil || len(*operation.Security) == 0 {
				t.Errorf("%s %s has no security requirement, so it would not require a token", method, route)
				continue
			}
			for _, requirement := range *operation.Security {
				scopes, ok := requirement[v1SecurityScheme]
				if !ok || len(requirement) != 1 {
					t.Errorf("%s %s: requirement %v must name only %s", method, route, requirement, v1SecurityScheme)
				}
				for _, scope := range scopes {
					if _, known := vocabulary[scope]; !known {
						t.Errorf("%s %s: scope %q is not in the vocabulary", method, route, scope)
					}
				}
			}
		}
	}
}

func TestV1AndOAuthShareOneScopeVocabulary(t *testing.T) {
	t.Parallel()

	v1 := loadContract(t, v1Contract)
	oauth := loadContract(t, oauthContract)

	scheme := v1.Components.SecuritySchemes[v1SecurityScheme].Value
	v1Scopes := slices.Sorted(maps.Keys(scheme.Flows.AuthorizationCode.Scopes))
	var oauthScopes []string
	for _, value := range oauth.Components.Schemas["Scope"].Value.Enum {
		oauthScopes = append(oauthScopes, value.(string))
	}
	slices.Sort(oauthScopes)

	if !slices.Equal(v1Scopes, oauthScopes) {
		t.Fatalf("v1 scopes %v differ from the OAuth Scope enum %v", v1Scopes, oauthScopes)
	}
}

func loadContract(t *testing.T, runfile string) *openapi3.T {
	t.Helper()

	path, err := bazel.Runfile(runfile)
	if err != nil {
		t.Fatal(err)
	}
	contract, err := openapi3.NewLoader().LoadFromFile(path)
	if err != nil {
		t.Fatal(err)
	}
	return contract
}
