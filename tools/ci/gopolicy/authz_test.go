package main

import (
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
)

func TestAnalyzeAuthz(t *testing.T) {
	const identityImport = "import \"github.com/tadoku/tadoku/services/tadoku-api/features/identity\"\n\n"
	for _, test := range []struct {
		name   string
		path   string
		source string
		want   []string
	}{
		{
			name:   "subject check in an application",
			path:   "services/tadoku-api/app/api/authz.go",
			source: "package api\n\nfunc f() {\n\tc.AllowedFor(ctx, p, id)\n\tc.AllowedForEach(ctx, p, ids)\n}\n",
			want:   []string{"subject-check-outside-authz", "subject-check-outside-authz"},
		},
		{
			name:   "subject check in another feature",
			path:   "services/tadoku-api/features/logs/logs_service.go",
			source: "package logs\n\nfunc f() { s.checker.AllowedFor(ctx, p, id) }\n",
			want:   []string{"subject-check-outside-authz"},
		},
		{
			name:   "subject check as a method value",
			path:   "services/tadoku-api/app/api/authz.go",
			source: "package api\n\nvar check = c.AllowedForEach\n",
			want:   []string{"subject-check-outside-authz"},
		},
		{
			name:   "subject check in the authz token subpackage",
			path:   "services/tadoku-api/features/authz/tokens/tokens_service.go",
			source: "package tokens\n\nfunc f() { c.AllowedFor(ctx, p, id) }\n",
			want:   []string{"subject-check-outside-authz"},
		},
		{
			name: "feature calls an identity mutation function",
			path: "services/tadoku-api/features/profile/profile_service.go",
			source: "package profile\n\n" + identityImport +
				"func f() { identity.SeedCanonicalDevelopmentAccounts(nil) }\n",
			want: []string{"identity-mutation-holder"},
		},
		{
			name:   "infra holds the identity service",
			path:   "services/tadoku-api/infra/postgres/x.go",
			source: "package postgres\n\n" + identityImport + "var s *identity.Service\n",
			want:   []string{"identity-mutation-holder"},
		},
		{
			name:   "authz reads roles",
			path:   "services/tadoku-api/features/authz/roles.go",
			source: "package authz\n\nfunc f() { r.checker.AllowedForEach(ctx, p, ids) }\n",
		},
		{
			name:   "permissions builds actor checks on it",
			path:   "services/tadoku-api/internal/permissions/checker.go",
			source: "package permissions\n\nfunc f() { c.AllowedFor(ctx, check, userID) }\n",
		},
		{
			name:   "tests may check a subject",
			path:   "services/tadoku-api/app/worker/worker_test.go",
			source: "package worker\n\nfunc f() { c.AllowedFor(ctx, p, id) }\n",
		},
		{
			name:   "actor check in an application",
			path:   "services/tadoku-api/app/api/authz.go",
			source: "package api\n\nfunc f() { c.Allowed(ctx, p) }\n",
		},
		{
			name: "feature holds the identity service",
			path: "services/tadoku-api/features/profile/profile_service.go",
			source: "package profile\n\n" + identityImport +
				"type Service struct{ identities *identity.Service }\n\nvar d = identity.NewDeletion(nil)\n",
			want: []string{"identity-mutation-holder", "identity-mutation-holder"},
		},
		{
			name: "aliased identity import",
			path: "services/tadoku-api/features/authz/authz_service.go",
			source: "package authz\n\n" +
				"import accounts \"github.com/tadoku/tadoku/services/tadoku-api/features/identity\"\n\n" +
				"var r *accounts.Repository\n",
			want: []string{"identity-mutation-holder"},
		},
		{
			name: "dot import of identity",
			path: "services/tadoku-api/features/profile/profile_service.go",
			source: "package profile\n\n" +
				"import . \"github.com/tadoku/tadoku/services/tadoku-api/features/identity\"\n\n" +
				"var s *Service\n",
			want: []string{"identity-mutation-holder"},
		},
		{
			name: "identity imported under two names",
			path: "services/tadoku-api/features/profile/profile_service.go",
			source: "package profile\n\n" + identityImport +
				"import ids \"github.com/tadoku/tadoku/services/tadoku-api/features/identity\"\n\n" +
				"var s *identity.Service\nvar r ids.Reader\n",
			want: []string{"identity-mutation-holder"},
		},
		{
			name: "feature reads through the reader",
			path: "services/tadoku-api/features/profile/profile_service.go",
			source: "package profile\n\n" + identityImport +
				"type Service struct {\n\tidentities *identity.ReadService\n\tusers identity.Reader\n}\n\n" +
				"var a identity.Account\n",
		},
		{
			name: "request identity is a different package",
			path: "services/tadoku-api/features/profile/profile_service.go",
			source: "package profile\n\n" +
				"import identity \"github.com/tadoku/tadoku/services/tadoku-api/internal/identity\"\n\n" +
				"var u *identity.Service\n",
		},
		{
			name:   "the application composes the identity service",
			path:   "services/tadoku-api/app/api/app.go",
			source: "package api\n\n" + identityImport + "type App struct{ identity *identity.Service }\n",
		},
		{
			name:   "feature tests may build identity fixtures",
			path:   "services/tadoku-api/features/profile/profile_service_test.go",
			source: "package profile\n\n" + identityImport + "var r = identity.NewRepository(nil)\n",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			file, err := parser.ParseFile(token.NewFileSet(), test.path, test.source, 0)
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, f := range analyzeAuthz(test.path, file) {
				got = append(got, f.rule)
			}
			if !slices.Equal(got, test.want) {
				t.Errorf("rules = %v, want %v", got, test.want)
			}
		})
	}
}

func TestCheckReportsAuthz(t *testing.T) {
	root := t.TempDir()
	dir := filepath.Join(root, "services", "tadoku-api", "app", "api")
	if err := os.MkdirAll(filepath.Join(root, "tools"), 0o755); err != nil {
		t.Fatal(err)
	}
	if err := os.MkdirAll(dir, 0o755); err != nil {
		t.Fatal(err)
	}
	source := "package api\n\nfunc f() { c.AllowedFor(ctx, p, id) }\n"
	if err := os.WriteFile(filepath.Join(dir, "x.go"), []byte(source), 0o644); err != nil {
		t.Fatal(err)
	}
	var out strings.Builder
	if err := check(root, &out); err == nil || !strings.Contains(out.String(), "subject-check-outside-authz") {
		t.Errorf("check() error = %v, want a subject-check-outside-authz violation; output:\n%s", err, out.String())
	}
}
