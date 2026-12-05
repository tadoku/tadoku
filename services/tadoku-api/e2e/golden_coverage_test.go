package e2e_test

import (
	"bufio"
	"io/fs"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/tools/bazel"
	"github.com/getkin/kin-openapi/openapi3"
)

// TestEveryOperationHasAGolden requires every operation in the OpenAPI contract to have at least one golden or
// journey request under testdata, so a new operation cannot ship without an HTTP golden through the production
// router. A request counts for the most specific path template it matches.
func TestEveryOperationHasAGolden(t *testing.T) {
	specPath, err := bazel.Runfile("services/tadoku-api/spec/openapi.yaml")
	if err != nil {
		t.Fatal(err)
	}
	contract, err := openapi3.NewLoader().LoadFromFile(specPath)
	if err != nil {
		t.Fatal(err)
	}
	type template struct {
		pattern *regexp.Regexp
		params  int
		ids     map[string]string
	}
	var templates []template
	for path, item := range contract.Paths.Map() {
		ids := map[string]string{}
		for method, operation := range item.Operations() {
			ids[method] = operation.OperationID
		}
		segments := strings.Split(path, "/")
		for i, segment := range segments {
			if strings.HasPrefix(segment, "{") {
				segments[i] = `[^/]+`
			} else {
				segments[i] = regexp.QuoteMeta(segment)
			}
		}
		templates = append(templates, template{
			pattern: regexp.MustCompile("^" + strings.Join(segments, "/") + "$"),
			params:  strings.Count(path, "{"),
			ids:     ids,
		})
	}

	covered := map[string]bool{}
	err = filepath.WalkDir("testdata", func(path string, entry fs.DirEntry, err error) error {
		if err != nil || entry.IsDir() || filepath.Ext(path) != ".http" || entry.Name() == "golden.http" {
			return err
		}
		file, err := os.Open(path)
		if err != nil {
			return err
		}
		defer file.Close()
		line, _ := bufio.NewReader(file).ReadString('\n')
		method, target, _ := strings.Cut(strings.TrimSpace(line), " ")
		target, _, _ = strings.Cut(target, " ")
		target, _, _ = strings.Cut(target, "?")
		best := -1
		for _, candidate := range templates {
			if candidate.ids[method] != "" && candidate.pattern.MatchString(target) && (best < 0 || candidate.params < best) {
				best = candidate.params
			}
		}
		for _, candidate := range templates {
			if candidate.ids[method] != "" && candidate.pattern.MatchString(target) && candidate.params == best {
				covered[candidate.ids[method]] = true
			}
		}
		return nil
	})
	if err != nil {
		t.Fatal(err)
	}
	for _, candidate := range templates {
		for _, id := range candidate.ids {
			if !covered[id] {
				t.Errorf("operation %s has no golden request under testdata; add a golden case for it", id)
			}
		}
	}
}
