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
	"AuthzProxyProxyAdminCheck":        "gateway callback that only reads; POST carries the forwarded request",
	"IdentityLogout":                   "cookie-session flow in TestIdentityV2SessionJourney",
	"IdentityOAuthAppCreate":           "account flow in TestOAuthAccountApps",
	"IdentityOAuthAppDelete":           "account flow in TestOAuthAccountApps",
	"IdentityOAuthAppSecretRegenerate": "account flow in TestOAuthAccountApps",
	"IdentityOAuthAppUpdate":           "account flow in TestOAuthAccountApps",
	"IdentityOAuthConnectionDelete":    "account flow in TestOAuthAccountApps",
	"IdentityPasswordUpdate":           "recovery flow in TestIdentityGeneratedRecoveryJourney",
	"IdentityProfileUpdate":            "settings flows in identity_settings_test.go",
	"IdentityRecoveryCreate":           "recovery flow in TestIdentityGeneratedRecoveryJourney",
	"IdentityRegistrationCreate":       "cookie-session flow in TestIdentityV2SessionJourney",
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

// TestEveryOperationHasAGolden requires every operation in the OpenAPI contract to have at least one request under
// testdata with a golden beside it, in a case or in a journey a step runner runs, so a new operation cannot ship
// without an HTTP golden through the production router. A request counts for the most specific path template it
// matches.
func TestEveryOperationHasAGolden(t *testing.T) {
	specPath, err := bazel.Runfile("services/tadoku-api/spec/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	contract, err := openapi3.NewLoader().LoadFromFile(specPath)
	if err != nil {
		t.Fatal(err)
	}
	type operationTemplate struct {
		pattern *regexp.Regexp
		params  int
		ids     map[string]string
	}
	var templates []operationTemplate
	for template, item := range contract.Paths.Map() {
		ids := map[string]string{}
		for method, operation := range item.Operations() {
			ids[method] = operation.OperationID
		}
		segments := strings.Split(template, "/")
		for i, segment := range segments {
			if strings.HasPrefix(segment, "{") {
				segments[i] = `[^/]+`
			} else {
				segments[i] = regexp.QuoteMeta(segment)
			}
		}
		templates = append(templates, operationTemplate{
			pattern: regexp.MustCompile("^" + strings.Join(segments, "/") + "$"),
			params:  strings.Count(template, "{"),
			ids:     ids,
		})
	}

	run, _, _, err := journeyRegistrations(".")
	if err != nil {
		t.Fatal(err)
	}
	goldens := map[string]bool{}
	requests := map[string]string{}
	err = walkFixtures("testdata", func(name string, contents []byte) error {
		switch {
		case path.Base(name) == "golden.http":
			goldens[path.Dir(name)] = true
		case path.Ext(name) == ".http":
			requests[name], _, _ = strings.Cut(string(contents), "\n")
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	covered := map[string]bool{}
	for name, line := range requests {
		journey, inJourneys := strings.CutPrefix(name, "journeys/")
		journey, _, _ = strings.Cut(journey, "/")
		if !goldens[path.Dir(name)] || inJourneys && !run[journey] {
			continue
		}
		method, target, _ := strings.Cut(strings.TrimSpace(line), " ")
		target, _, _ = strings.Cut(target, " ")
		target, _, _ = strings.Cut(target, "?")
		best := -1
		for _, candidate := range templates {
			if candidate.ids[method] != "" && candidate.pattern.MatchString(target) &&
				(best < 0 || candidate.params < best) {
				best = candidate.params
			}
		}
		for _, candidate := range templates {
			if candidate.ids[method] != "" && candidate.pattern.MatchString(target) && candidate.params == best {
				covered[candidate.ids[method]] = true
			}
		}
	}
	for _, candidate := range templates {
		for _, id := range candidate.ids {
			if !covered[id] {
				t.Errorf("operation %s has no golden request under testdata; add a golden case for it", id)
			}
		}
	}
}
