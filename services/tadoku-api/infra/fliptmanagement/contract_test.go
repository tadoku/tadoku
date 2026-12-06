package fliptmanagement_test

import (
	"encoding/json"
	"os"
	"slices"
	"testing"

	"github.com/bazelbuild/rules_go/go/runfiles"
	"go.yaml.in/yaml/v3"
)

// flagMismatch lists the flag keys that only the Flipt features file or only the flag contract declares.
func flagMismatch(features, contract []byte) (onlyFlipt, onlyContract []string, err error) {
	var file struct {
		Flags []struct {
			Key string `yaml:"key"`
		} `yaml:"flags"`
	}
	if err := yaml.Unmarshal(features, &file); err != nil {
		return nil, nil, err
	}
	var declared struct {
		BooleanFlags map[string]json.RawMessage `json:"booleanFlags"`
	}
	if err := json.Unmarshal(contract, &declared); err != nil {
		return nil, nil, err
	}
	served := map[string]bool{}
	for _, flag := range file.Flags {
		served[flag.Key] = true
		if _, ok := declared.BooleanFlags[flag.Key]; !ok {
			onlyFlipt = append(onlyFlipt, flag.Key)
		}
	}
	for key := range declared.BooleanFlags {
		if !served[key] {
			onlyContract = append(onlyContract, key)
		}
	}
	slices.Sort(onlyContract)
	return onlyFlipt, onlyContract, nil
}

func TestFliptFeaturesDeclareExactlyTheContractFlags(t *testing.T) {
	read := func(path string) []byte {
		location, err := runfiles.Rlocation(path)
		if err != nil {
			t.Fatal(err)
		}
		data, err := os.ReadFile(location)
		if err != nil {
			t.Fatal(err)
		}
		return data
	}
	onlyFlipt, onlyContract, err := flagMismatch(
		read("tadoku/k8s/dev/base/flipt/features.yaml"), read("tadoku/feature-flags.contract.json"))
	if err != nil {
		t.Fatal(err)
	}
	if len(onlyFlipt)+len(onlyContract) > 0 {
		t.Errorf("only in k8s/dev/base/flipt/features.yaml: %v; only in feature-flags.contract.json: %v; "+
			"declare each flag in both", onlyFlipt, onlyContract)
	}
}

func TestFlagMismatchReadsEveryEntryShape(t *testing.T) {
	contract := []byte(`{"booleanFlags": {"synthetic-flag": {"safeDefault": false}}}`)
	tests := []struct {
		name, features string
		onlyFlipt      []string
		onlyContract   []string
	}{
		{name: "matching", features: "flags:\n  - key: synthetic-flag\n"},
		{name: "key after another field", features: "flags:\n  - name: Synthetic\n    key: synthetic-flag\n"},
		{
			name:      "flow-style stray flag",
			features:  "flags:\n  - key: synthetic-flag\n  - {key: stray, type: BOOLEAN_FLAG_TYPE}\n",
			onlyFlipt: []string{"stray"},
		},
		{
			name:         "contract flag missing",
			features:     "flags: []\nsegments:\n  - key: synthetic-flag\n",
			onlyContract: []string{"synthetic-flag"},
		},
	}
	for _, tt := range tests {
		t.Run(tt.name, func(t *testing.T) {
			onlyFlipt, onlyContract, err := flagMismatch([]byte(tt.features), contract)
			if err != nil {
				t.Fatal(err)
			}
			if !slices.Equal(onlyFlipt, tt.onlyFlipt) || !slices.Equal(onlyContract, tt.onlyContract) {
				t.Errorf("onlyFlipt=%v onlyContract=%v, want %v and %v", onlyFlipt, onlyContract,
					tt.onlyFlipt, tt.onlyContract)
			}
		})
	}
}
