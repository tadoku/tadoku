package main

import (
	"os"
	"path/filepath"
	"strings"
	"testing"

	"github.com/bazelbuild/rules_go/go/runfiles"
)

const api = "github.com/tadoku/tadoku/services/tadoku-api/"

var configFile string

var compliant = map[string]string{
	"app/api/app.go":                         imports("api", "features/logs", "internal/identity"),
	"app/worker/runtime.go":                  imports("worker", "features/jobqueue"),
	"app/worker/fixture_test.go":             imports("worker", "app/permissionmodel"),
	"app/tenantlifecycle/accounts.go":        imports("tenantlifecycle", "app/permissionmodel"),
	"app/permissionmodel/permissionmodel.go": imports("permissionmodel", "features/authz", "internal/permissions"),
	"features/logs/logs_service.go":          imports("logs", "domain/activities"),
}

func TestPolicy(t *testing.T) {
	for _, test := range []struct {
		name  string
		files map[string]string
		want  string
	}{
		{name: "compliant tree"},
		{
			name:  "worker library imports the permission model",
			files: map[string]string{"app/worker/model.go": imports("worker", "app/permissionmodel")},
			want:  `rule "test-only-permission-model"`,
		},
		{
			name:  "worker test imports the permission model",
			files: map[string]string{"app/worker/model_test.go": imports("worker", "app/permissionmodel")},
		},
		{
			name: "external test packages import their own package",
			files: map[string]string{
				"app/api/app_test.go":                         imports("api_test", "app/api"),
				"app/worker/runtime_test.go":                  imports("worker_test", "app/worker"),
				"app/permissionmodel/permissionmodel_test.go": imports("permissionmodel_test", "app/permissionmodel"),
			},
		},
		{
			name:  "api imports the worker",
			files: map[string]string{"app/api/jobs.go": imports("api", "app/worker")},
			want:  `import "` + api + `app/worker" is denied by policy "api-application"`,
		},
		{
			name:  "worker imports the api",
			files: map[string]string{"app/worker/jobs.go": imports("worker", "app/api")},
			want:  `import "` + api + `app/api" is denied by policy "worker-application"`,
		},
		{
			name:  "unlisted application package",
			files: map[string]string{"app/shared/shared.go": imports("shared", "features/logs")},
			want:  `"local:services/tadoku-api/app/shared" is not covered by any depolicy policy`,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			root := tree(t, test.files)
			var out strings.Builder
			err := check(root, &out)
			if test.want == "" {
				if err != nil {
					t.Fatalf("check() = %v, want nil; output:\n%s", err, out.String())
				}
				return
			}
			if err == nil {
				t.Fatalf("check() = nil, want a violation containing %s; output:\n%s", test.want, out.String())
			}
			if !strings.Contains(out.String(), test.want) {
				t.Errorf("output does not contain %s:\n%s", test.want, out.String())
			}
		})
	}
}

func imports(pkg string, paths ...string) string {
	source := "package " + pkg + "\n\nimport (\n"
	for _, path := range paths {
		source += "\t_ \"" + api + path + "\"\n"
	}
	return source + ")\n"
}

func tree(t *testing.T, extra map[string]string) string {
	t.Helper()
	t.Setenv("GO111MODULE", "off")
	config, err := runfiles.Rlocation(configFile)
	if err != nil {
		t.Fatal(err)
	}
	source, err := os.ReadFile(config)
	if err != nil {
		t.Fatal(err)
	}
	root := t.TempDir()
	write(t, root, ".depolicy.yaml", string(source))
	write(t, root, "go.mod", "module github.com/tadoku/tadoku\n\ngo 1.26\n")
	for _, files := range []map[string]string{compliant, extra} {
		for name, content := range files {
			write(t, root, "services/tadoku-api/"+name, content)
		}
	}
	return root
}

func write(t *testing.T, root, name, content string) {
	t.Helper()
	path := filepath.Join(root, name)
	if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(path, []byte(content), 0o644); err != nil {
		t.Fatal(err)
	}
}
