package main

import (
	"bytes"
	"errors"
	"io"
	"os"
	"slices"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/runfiles"
	"github.com/kelseyhightower/envconfig"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"go.yaml.in/yaml/v3"
)

const requiredWithoutDefault = `{{range .}}` +
	`{{if and (eq (.Tags.Get "required") "true") (eq (.Tags.Get "default") "")}}{{.Key}}
{{end}}{{end}}`

// unsetVariables returns the keys that the named container of the manifest's Deployments does not set.
func unsetVariables(manifest []byte, container string, keys []string) ([]string, error) {
	set := map[string]bool{}
	found := false
	decoder := yaml.NewDecoder(bytes.NewReader(manifest))
	for {
		var document struct {
			Kind string `yaml:"kind"`
			Spec struct {
				Template struct {
					Spec struct {
						Containers []struct {
							Name string `yaml:"name"`
							Env  []struct {
								Name string `yaml:"name"`
							} `yaml:"env"`
						} `yaml:"containers"`
					} `yaml:"spec"`
				} `yaml:"template"`
			} `yaml:"spec"`
		}
		err := decoder.Decode(&document)
		if errors.Is(err, io.EOF) {
			break
		}
		if err != nil {
			return nil, err
		}
		for _, c := range document.Spec.Template.Spec.Containers {
			if document.Kind == "Deployment" && c.Name == container {
				found = true
				for _, env := range c.Env {
					set[env.Name] = true
				}
			}
		}
	}
	if !found {
		return nil, errors.New("no Deployment container named " + container)
	}
	var unset []string
	for _, key := range keys {
		if !set[key] {
			unset = append(unset, key)
		}
	}
	return unset, nil
}

func TestDevManifestSetsEveryRequiredVariable(t *testing.T) {
	path, err := runfiles.Rlocation("tadoku/k8s/dev/base/services/tadoku-api.yaml")
	if err != nil {
		t.Fatal(err)
	}
	manifest, err := os.ReadFile(path)
	if err != nil {
		t.Fatal(err)
	}
	var keys strings.Builder
	if err := envconfig.Usagef("API", &config{}, &keys, requiredWithoutDefault); err != nil {
		t.Fatal(err)
	}
	required := append(strings.Fields(keys.String()), postgresconfig.Required("API_POSTGRES")...)
	if !slices.Contains(required, "API_JWKS") {
		t.Fatalf("required variables %v lack API_JWKS; the template no longer matches envconfig", required)
	}
	unset, err := unsetVariables(manifest, "tadoku-api", required)
	if err != nil {
		t.Fatal(err)
	}
	if len(unset) > 0 {
		t.Errorf("k8s/dev/base/services/tadoku-api.yaml does not set %v, which have no default", unset)
	}
}

func TestUnsetVariablesReadsTheContainerEnvironment(t *testing.T) {
	manifest := []byte(`kind: Namespace
---
kind: Deployment
spec:
  template:
    spec:
      containers:
        - name: sidecar
          env:
            - {name: API_A, value: "1"}
        - name: tadoku-api
          env:
            # - {name: API_A, value: "1"}
            - name: API_B
              valueFrom: {secretKeyRef: {name: s, key: b}}
`)
	unset, err := unsetVariables(manifest, "tadoku-api", []string{"API_A", "API_B"})
	if err != nil {
		t.Fatal(err)
	}
	if !slices.Equal(unset, []string{"API_A"}) {
		t.Errorf("unset = %v, want [API_A]: a commented entry or another container's does not count", unset)
	}
	if _, err := unsetVariables(manifest, "missing", nil); err == nil {
		t.Error("expected an error for a missing container")
	}
}
