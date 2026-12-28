package main_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/runfiles"
)

func TestFeatureFlagImports(t *testing.T) {
	binary, err := runfiles.Rlocation(os.Getenv("GOPOLICY"))
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		file      string
		forbidden bool
	}{
		{"transport/http/oauth.go", true},
		{"domain/logscore/score.go", true},
		{"features/logs/logs_service.go", true},
		{"infra/postgres/pool.go", true},
		{"app/api/oauth.go", false},
		{"cmd/tadoku-api/main.go", false},
		{"infra/flipt/client.go", false},
		{"infra/flipt/provider.go", false},
		{"internal/testflipt/fixture.go", false},
	} {
		t.Run(test.file, func(t *testing.T) {
			root := t.TempDir()
			file := "services/tadoku-api/" + test.file
			path := filepath.Join(root, file)
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			const source = "package sample\n\n" +
				"import _ \"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags\"\n"
			if err := os.WriteFile(path, []byte(source), 0o644); err != nil {
				t.Fatal(err)
			}
			cmd := exec.Command(binary)
			cmd.Env = append(os.Environ(), "BUILD_WORKSPACE_DIRECTORY="+root)
			out, err := cmd.CombinedOutput()
			reported := strings.Contains(string(out), file+":3: feature-flags:") &&
				strings.Contains(string(out), "gate the request")
			if (err != nil) != test.forbidden || reported != test.forbidden {
				t.Fatalf("gopolicy error = %v, want forbidden = %v\n%s", err, test.forbidden, out)
			}
		})
	}
}
