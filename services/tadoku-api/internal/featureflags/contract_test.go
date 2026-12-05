package featureflags

import (
	"encoding/json"
	"os"
	"testing"

	"github.com/bazelbuild/rules_go/go/tools/bazel"
)

type contractFixture struct {
	BooleanFlags map[string]struct {
		SafeDefault bool `json:"safeDefault"`
	} `json:"booleanFlags"`
}

func TestRegistryMatchesCrossStackContract(t *testing.T) {
	path, err := bazel.Runfile("feature-flags.contract.json")
	if err != nil {
		t.Fatalf("bazel.Runfile() error = %v, want nil", err)
	}
	contents, err := os.ReadFile(path)
	if err != nil {
		t.Fatalf("os.ReadFile() error = %v, want nil", err)
	}

	var fixture contractFixture
	if err := json.Unmarshal(contents, &fixture); err != nil {
		t.Fatalf("json.Unmarshal() error = %v, want nil", err)
	}
	if len(fixture.BooleanFlags) != 1 {
		t.Fatalf("len(fixture.BooleanFlags) = %d, want 1", len(fixture.BooleanFlags))
	}
	for _, flag := range []BooleanFlag{ReleaseWebV3} {
		definition, ok := fixture.BooleanFlags[flag.Key()]
		if !ok {
			t.Fatalf("fixture.BooleanFlags[%q] missing, want present", flag.Key())
		}
		if want := flag.SafeDefault(); definition.SafeDefault != want {
			t.Errorf("definition.SafeDefault = %v, want %v", definition.SafeDefault, want)
		}
	}
}
