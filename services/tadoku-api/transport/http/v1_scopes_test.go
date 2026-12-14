package http

import (
	"maps"
	stdhttp "net/http"
	"slices"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/tools/bazel"
	"github.com/getkin/kin-openapi/openapi3"

	v1 "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/v1"
)

// TestV1ScopesMatchTheContract keeps v1Scopes equal to the security requirement spec/v1 documents for every v1 route
// the server registers, so admission never admits a token the contract refuses or refuses one it admits.
func TestV1ScopesMatchTheContract(t *testing.T) {
	path, err := bazel.Runfile("services/tadoku-api/spec/v1/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	contract, err := openapi3.NewLoader().LoadFromFile(path)
	if err != nil {
		t.Fatal(err)
	}
	documented := map[string][]string{}
	for path, item := range contract.Paths.Map() {
		for method, operation := range item.Operations() {
			if operation.Security == nil {
				t.Errorf("%s names no security requirement of its own", operation.OperationID)
				continue
			}
			anyOf := []string{}
			for _, requirement := range *operation.Security {
				scopes, ok := requirement["tadokuOAuth"]
				if !ok || len(requirement) != 1 {
					t.Errorf("%s: requirement %v must name only tadokuOAuth", operation.OperationID, requirement)
				}
				if len(scopes) > 1 {
					t.Errorf("%s needs %v together; v1Scopes admits a token with any one listed scope",
						operation.OperationID, scopes)
				}
				if len(scopes) == 0 {
					anyOf = []string{}
					break
				}
				anyOf = append(anyOf, scopes...)
			}
			slices.Sort(anyOf)
			documented[method+" /v1"+path] = anyOf
		}
	}

	registered := &patternRecorder{ServeMux: stdhttp.NewServeMux()}
	v1.HandlerWithOptions(v1.NewStrictHandler(v1Server{}, nil), v1.StdHTTPServerOptions{
		BaseURL:    "/v1",
		BaseRouter: registered,
	})
	slices.Sort(registered.patterns)
	if got := slices.Sorted(maps.Keys(v1Scopes)); !slices.Equal(got, registered.patterns) {
		t.Errorf("v1Scopes covers %v, the server registers %v", got, registered.patterns)
	}
	for _, pattern := range registered.patterns {
		got := slices.Sorted(slices.Values(v1Scopes[pattern]))
		if want, ok := documented[pattern]; !ok || !slices.Equal(got, want) {
			t.Errorf("v1Scopes[%s]=%v, spec/v1 admits a token with any of %v", pattern, got, want)
		}
	}
}

// TestV1LogWritesAreTheRoutesThatChangeALog keeps every v1 route that changes a log spending one of its user's log
// writes: each registered route other than a GET, except the score preview, which saves nothing.
func TestV1LogWritesAreTheRoutesThatChangeALog(t *testing.T) {
	registered := &patternRecorder{ServeMux: stdhttp.NewServeMux()}
	v1.HandlerWithOptions(v1.NewStrictHandler(v1Server{}, nil), v1.StdHTTPServerOptions{
		BaseURL:    "/v1",
		BaseRouter: registered,
	})
	var changing []string
	for _, pattern := range registered.patterns {
		if !strings.HasPrefix(pattern, "GET ") && pattern != "POST /v1/logs/score-preview" {
			changing = append(changing, pattern)
		}
	}
	slices.Sort(changing)
	var got []string
	for pattern, logWrite := range v1LogWrites {
		if logWrite {
			got = append(got, pattern)
		}
	}
	if slices.Sort(got); !slices.Equal(got, changing) {
		t.Errorf("v1LogWrites=%v, the routes that change a log are %v", got, changing)
	}
}

type patternRecorder struct {
	*stdhttp.ServeMux
	patterns []string
}

func (r *patternRecorder) HandleFunc(pattern string, _ func(stdhttp.ResponseWriter, *stdhttp.Request)) {
	r.patterns = append(r.patterns, pattern)
}
