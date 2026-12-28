package main_test

import (
	"os"
	"os/exec"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/runfiles"
)

func TestIdentityMutationHolder(t *testing.T) {
	binary, err := runfiles.Rlocation(os.Getenv("GOPOLICY"))
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name        string
		declaration string
		forbidden   bool
	}{
		{"account list", "var _ identity.AccountList", false},
		{"deletion constructor", "var _ = identity.NewDeletion(nil)", true},
	} {
		t.Run(test.name, func(t *testing.T) {
			root := t.TempDir()
			const file = "services/tadoku-api/features/profile/profile_service.go"
			path := filepath.Join(root, file)
			if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
				t.Fatal(err)
			}
			source := "package profile\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/features/identity\"\n\n" +
				test.declaration + "\n"
			if err := os.WriteFile(path, []byte(source), 0o644); err != nil {
				t.Fatal(err)
			}
			cmd := exec.Command(binary)
			cmd.Env = append(os.Environ(), "BUILD_WORKSPACE_DIRECTORY="+root)
			out, err := cmd.CombinedOutput()
			reported := strings.Contains(string(out), file+":5: identity-mutation-holder:")
			if (err != nil) != test.forbidden || reported != test.forbidden {
				t.Fatalf("gopolicy error = %v, want forbidden = %v\n%s", err, test.forbidden, out)
			}
		})
	}
}
