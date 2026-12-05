package e2e_test

import (
	"net/http"
	"path"
	"regexp"
	"slices"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/tools/bazel"
	"github.com/getkin/kin-openapi/openapi3"
)

var journeylessOperations = map[string]string{
	"AuthzProxyProxyAdminCheck":  "gateway callback that only reads; POST carries the forwarded request",
	"IdentityLogout":             "cookie-session flow in TestIdentityV2SessionJourney",
	"IdentityPasswordUpdate":     "recovery flow in TestIdentityGeneratedRecoveryJourney",
	"IdentityProfileUpdate":      "settings flows in identity_settings_test.go",
	"IdentityRecoveryCreate":     "recovery flow in TestIdentityGeneratedRecoveryJourney",
	"IdentityRegistrationCreate": "cookie-session flow in TestIdentityV2SessionJourney",
}

// TestMutatingOperationsHaveJourneys requires every mutating operation in the contract to be sent by at least one
// step of a journey a step runner runs, unless journeylessOperations names where else its flow is proven.
func TestMutatingOperationsHaveJourneys(t *testing.T) {
	specPath, err := bazel.Runfile("services/tadoku-api/spec/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	contract, err := openapi3.NewLoader().LoadFromFile(specPath)
	if err != nil {
		t.Fatal(err)
	}

	run, _, _, err := journeyRegistrations(".")
	if err != nil {
		t.Fatal(err)
	}
	var sent []string
	err = walkFixtures(journeysDir, func(name string, contents []byte) error {
		journey, _, _ := strings.Cut(name, "/")
		if path.Base(name) == "request.http" && run[journey] {
			line, _, _ := strings.Cut(string(contents), "\n")
			method, target, _ := strings.Cut(line, " ")
			target, _, _ = strings.Cut(target, " ")
			target, _, _ = strings.Cut(target, "?")
			sent = append(sent, method+" "+target)
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}

	pathParameter := regexp.MustCompile(`\\\{[^}]+\\\}`)
	for template, item := range contract.Paths.Map() {
		for method, operation := range item.Operations() {
			if method == http.MethodGet || method == http.MethodHead || method == http.MethodOptions {
				continue
			}
			route := pathParameter.ReplaceAllString(regexp.QuoteMeta(template), "[^/]+")
			pattern := regexp.MustCompile("^" + method + " " + route + "$")
			covered := slices.ContainsFunc(sent, pattern.MatchString)
			_, listed := journeylessOperations[operation.OperationID]
			switch {
			case covered && listed:
				t.Errorf("%s has a journey step; remove it from journeylessOperations", operation.OperationID)
			case !covered && !listed:
				t.Errorf(
					"%s %s (%s) is sent by no journey step; add one under testdata/journeys",
					method,
					template,
					operation.OperationID,
				)
			}
		}
	}
}
