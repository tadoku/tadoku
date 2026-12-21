package main_test

import (
	"errors"
	"os"
	"os/exec"
	"path/filepath"
	"slices"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/runfiles"
)

const allowlist = "tools/ci/gopolicy/test-layout-allowlist.txt"

// TestTestLayout runs the built gopolicy binary on fixture trees, as CI runs it on the repository.
func TestTestLayout(t *testing.T) {
	binary, err := runfiles.Rlocation(os.Getenv("GOPOLICY"))
	if err != nil {
		t.Fatal(err)
	}
	for _, test := range []struct {
		name  string
		files map[string]string
		want  []string // test-layout findings, as "location: test-layout"
	}{
		{
			name:  "white-box test",
			files: map[string]string{"services/shelf/books/books_test.go": "package books\n"},
			want:  []string{"services/shelf/books/books_test.go:1"},
		},
		{
			name:  "black-box test",
			files: map[string]string{"services/shelf/books/books_test.go": "package books_test\n"},
		},
		{
			name: "export_test.go back door",
			files: map[string]string{
				"services/shelf/books/export_test.go": "package books\n",
				"services/shelf/books/books_test.go":  "package books_test\n",
			},
			want: []string{"services/shelf/books/export_test.go:1"},
		},
		{
			name: "test in package main",
			files: map[string]string{
				"services/shelf/cmd/shelf/main_test.go": "package main\n",
				"tools/ci/lint/lint_test.go":            "package main\n",
			},
			want: []string{"services/shelf/cmd/shelf/main_test.go:1", "tools/ci/lint/lint_test.go:1"},
		},
		{
			name:  "binary run from package main_test",
			files: map[string]string{"tools/ci/lint/lint_test.go": "package main_test\n"},
		},
		{
			name:  "white-box test behind a build tag",
			files: map[string]string{"services/shelf/books/books_test.go": "//go:build integration\n\npackage books\n"},
			want:  []string{"services/shelf/books/books_test.go:3"},
		},
		{
			name: "any package in a service's top-level e2e",
			files: map[string]string{
				"services/shelf/e2e/api_test.go":     "package e2e\n",
				"services/shelf/e2e/harness_test.go": "package e2e_test\n",
			},
		},
		{
			name:  "nested e2e directory",
			files: map[string]string{"services/shelf/books/e2e/api_test.go": "package e2e\n"},
			want:  []string{"services/shelf/books/e2e/api_test.go:1"},
		},
		{
			name:  "white-box code outside a test file",
			files: map[string]string{"services/shelf/books/books.go": "package books\n"},
		},
		{
			name: "allowlisted white-box test",
			files: map[string]string{
				"services/shelf/books/books_test.go": "package books\n",
				allowlist:                            "# comment\n\nservices/shelf/books/books_test.go\n",
			},
		},
		{
			name: "stale entry for a converted test",
			files: map[string]string{
				"services/shelf/books/books_test.go": "package books_test\n",
				allowlist:                            "# comment\nservices/shelf/books/books_test.go\n",
			},
			want: []string{allowlist + ":2"},
		},
		{
			name: "stale entry for a deleted test",
			files: map[string]string{
				"services/shelf/books/books_test.go": "package books\n",
				allowlist: "services/shelf/books/books_test.go\n" +
					"services/shelf/gone_test.go\n",
			},
			want: []string{allowlist + ":2"},
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			root := t.TempDir()
			for _, dir := range []string{"services", "tools"} {
				if err := os.MkdirAll(filepath.Join(root, dir), 0o755); err != nil {
					t.Fatal(err)
				}
			}
			for name, content := range test.files {
				path := filepath.Join(root, name)
				if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
					t.Fatal(err)
				}
				if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
					t.Fatal(err)
				}
			}
			command := exec.Command(binary)
			command.Env = append(os.Environ(), "BUILD_WORKSPACE_DIRECTORY="+root)
			output, err := command.Output()
			var exit *exec.ExitError
			if err != nil && !errors.As(err, &exit) {
				t.Fatal(err)
			}
			var got []string
			for _, line := range strings.Split(string(output), "\n") {
				if location, _, ok := strings.Cut(line, ": test-layout: "); ok {
					got = append(got, location)
				}
			}
			slices.Sort(got)
			if !slices.Equal(got, test.want) {
				t.Errorf("test-layout findings = %q, want %q; output:\n%s", got, test.want, output)
			}
			if failed := err != nil; failed != (len(test.want) > 0) {
				t.Errorf("gopolicy failed = %v, want %v; output:\n%s", failed, len(test.want) > 0, output)
			}
		})
	}
}
