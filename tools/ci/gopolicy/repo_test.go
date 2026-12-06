package main

import (
	"go/parser"
	"go/token"
	"slices"
	"testing"
)

const postgresImport = "import \"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres\"\n\n"

func TestAnalyzeRepo(t *testing.T) {
	for _, test := range []struct {
		name   string
		path   string
		source string
		want   []string
	}{
		{
			name: "feature opens a transaction",
			path: "services/tadoku-api/features/identity/identity_development_service.go",
			source: "package identity\n\n" + postgresImport +
				"func Seed() error { return postgres.RunInTransaction(nil, nil, nil) }\n",
			want: []string{"transaction-owner"},
		},
		{
			name: "feature opens a read-only transaction",
			path: "services/tadoku-api/features/jobqueue/jobqueue_service.go",
			source: "package jobqueue\n\n" + postgresImport +
				"func Read() error { return postgres.RunReadOnly(nil, nil, nil) }\n",
			want: []string{"transaction-owner"},
		},
		{
			name: "aliased postgres import",
			path: "services/tadoku-api/transport/http/x.go",
			source: "package http\n\nimport pg \"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres\"\n\n" +
				"func Seed() error { return pg.RunInTransaction(nil, nil, nil) }\n",
			want: []string{"transaction-owner"},
		},
		{
			name: "feature begins a pgx transaction",
			path: "services/tadoku-api/features/logs/logs_service.go",
			source: "package logs\n\nimport \"github.com/jackc/pgx/v5\"\n\n" +
				"func Use(pool any) {\n\tpgx.BeginFunc(nil, nil, nil)\n\tpool.Begin(nil)\n}\n",
			want: []string{"transaction-owner", "transaction-owner"},
		},
		{
			name:   "feature keeps the transaction runner as a value",
			path:   "services/tadoku-api/features/logs/logs_service.go",
			source: "package logs\n\n" + postgresImport + "var run = postgres.RunInTransaction\n",
			want:   []string{"transaction-owner"},
		},
		{
			name:   "application begins a raw transaction",
			path:   "services/tadoku-api/app/api/posts.go",
			source: "package api\n\nfunc Use(db any) { db.Begin(nil) }\n",
			want:   []string{"transaction-owner"},
		},
		{
			name: "other application package names a repository",
			path: "services/tadoku-api/app/permissionmodel/model.go",
			source: "package permissionmodel\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/features/authz\"\n\n" +
				"var _ = authz.NewRepository\n",
			want: []string{"repository-in-app"},
		},
		{
			name: "application owns transactions",
			path: "services/tadoku-api/app/api/posts.go",
			source: "package api\n\n" + postgresImport +
				"func Seed() error { return postgres.RunInTransaction(nil, nil, nil) }\n",
		},
		{
			name: "composition roots and test support open transactions",
			path: "services/tadoku-api/cmd/tadoku-tenant/access_token.go",
			source: "package main\n\n" + postgresImport +
				"func Seed() error { return postgres.RunInTransaction(nil, nil, nil) }\n",
		},
		{
			name:   "test support begins transactions",
			path:   "services/tadoku-api/internal/testpostgres/database.go",
			source: "package testpostgres\n\nfunc Use(pool any) { pool.Begin(nil) }\n",
		},
		{
			name: "transaction in a loop",
			path: "services/tadoku-api/app/api/posts.go",
			source: "package api\n\n" + postgresImport +
				"func Retry() {\n\tfor {\n\t\tif postgres.RunInTransaction(nil, nil, nil) == nil {\n" +
				"\t\t\treturn\n\t\t}\n\t}\n}\n\n" +
				"func Each(items []int) {\n\tfor range items {\n" +
				"\t\t_ = postgres.RunInTransaction(nil, nil, nil)\n\t}\n}\n",
			want: []string{"transaction-retry", "transaction-retry"},
		},
		{
			name: "loop inside the transaction",
			path: "services/tadoku-api/app/api/posts.go",
			source: "package api\n\n" + postgresImport +
				"func Use(items []int) error {\n\treturn postgres.RunInTransaction(nil, nil, func() error {\n" +
				"\t\tfor range items {\n\t\t}\n\t\treturn nil\n\t})\n}\n",
		},
		{
			name: "retry library",
			path: "services/tadoku-api/app/worker/x.go",
			source: "package worker\n\nimport (\n\t\"github.com/cenkalti/backoff/v4\"\n" +
				"\tretry \"github.com/avast/retry-go\"\n)\n\nvar _, _ = backoff.NewExponentialBackOff, retry.Do\n",
			want: []string{"transaction-retry", "transaction-retry"},
		},
		{
			name: "comparing the actor with guest",
			path: "services/tadoku-api/app/api/x.go",
			source: "package api\n\nfunc Use(subject string) bool {\n\tswitch subject {\n\tcase \"guest\":\n" +
				"\t\treturn true\n\t}\n\treturn subject != \"guest\"\n}\n",
			want: []string{"actor-subject", "actor-subject"},
		},
		{
			name: "guest as a value",
			path: "services/tadoku-api/features/authz/domain.go",
			source: "package authz\n\ntype Role string\n\nconst RoleGuest Role = \"guest\"\n\n" +
				"func use() map[string]string { return map[string]string{\"id\": \"guest\"} }\n",
		},
		{
			name:   "identity parses the subject",
			path:   "services/tadoku-api/internal/identity/user.go",
			source: "package identity\n\nfunc ParseSubject(subject string) bool { return subject == \"guest\" }\n",
		},
		{
			name: "re-parsing the subject",
			path: "services/tadoku-api/app/api/x.go",
			source: "package api\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/identity\"\n\n" +
				"var _, _ = identity.ParseSubject(\"x\")\n",
			want: []string{"actor-subject"},
		},
		{
			name: "authentication parses the subject",
			path: "services/tadoku-api/transport/http/authentication.go",
			source: "package http\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/identity\"\n\n" +
				"var _, _ = identity.ParseSubject(\"x\")\n",
		},
		{
			name: "transport holds the checker",
			path: "services/tadoku-api/transport/http/x.go",
			source: "package http\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"type admin struct{ checker *permissions.Checker }\n\nvar _ = permissions.NewChecker\n",
			want: []string{"actor-authorization", "actor-authorization"},
		},
		{
			name: "feature holds the checker",
			path: "services/tadoku-api/features/logs/logs_service.go",
			source: "package logs\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"var _ = permissions.NewChecker\n",
			want: []string{"actor-authorization"},
		},
		{
			name: "authz holds the checker",
			path: "services/tadoku-api/features/authz/roles.go",
			source: "package authz\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"type Roles struct{ checker *permissions.Checker }\n",
		},
		{
			name:   "raw guest literal",
			path:   "services/tadoku-api/app/api/x.go",
			source: "package api\n\nfunc Use(subject string) bool { return subject == `guest` }\n",
			want:   []string{"actor-subject"},
		},
		{
			name: "transaction helper in a loop",
			path: "services/tadoku-api/app/api/posts.go",
			source: "package api\n\n" + postgresImport +
				"type Application struct{}\n\n" +
				"func write() error { return postgres.RunInTransaction(nil, nil, nil) }\n\n" +
				"func (a *Application) save() error { return write() }\n\n" +
				"func (a *Application) Retry() {\n\tfor a.save() != nil {\n\t}\n\tfor {\n\t\t_ = write()\n\t}\n}\n",
			want: []string{"transaction-retry", "transaction-retry"},
		},
		{
			name: "transport uses the ban gate",
			path: "services/tadoku-api/transport/http/banned_users.go",
			source: "package http\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"var _ permissions.Admission\n",
		},
		{
			name: "application holds the checker",
			path: "services/tadoku-api/app/api/application.go",
			source: "package api\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"type Application struct{ checker *permissions.Checker }\n",
		},
		{
			name: "application calls a repository",
			path: "services/tadoku-api/app/worker/application.go",
			source: "package worker\n\nimport (\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue\"\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/features/posts\"\n)\n\n" +
				"var _ = jobqueue.NewService(jobqueue.NewRepository(nil))\n\nvar _ *posts.PostsRepository\n",
			want: []string{"repository-in-app", "repository-in-app"},
		},
		{
			name: "composition roots construct repositories",
			path: "services/tadoku-api/app/tenantlifecycle/x.go",
			source: "package tenantlifecycle\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/features/identity\"\n\n" +
				"var _ = identity.NewRepository(nil)\n",
		},
		{
			name: "mocking library",
			path: "services/tadoku-api/features/logs/logs_service_test.go",
			source: "package logs\n\nimport (\n\t\"go.uber.org/mock/gomock\"\n" +
				"\t\"github.com/stretchr/testify/mock\"\n)\n\nvar _, _ = gomock.NewController, mock.Anything\n",
			want: []string{"test-double", "test-double"},
		},
		{
			name: "tests may open transactions anywhere",
			path: "services/tadoku-api/features/logs/logs_service_test.go",
			source: "package logs\n\n" + postgresImport +
				"func Use() bool {\n\tfor {\n\t\t_ = postgres.RunInTransaction(nil, nil, nil)\n" +
				"\t\treturn \"x\" == \"guest\"\n\t}\n}\n",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			file, err := parser.ParseFile(token.NewFileSet(), test.path, test.source, 0)
			if err != nil {
				t.Fatal(err)
			}

			var got []string
			for _, f := range analyzeRepo(test.path, file) {
				got = append(got, f.rule)
			}

			if !slices.Equal(got, test.want) {
				t.Errorf("rules = %q, want %q", got, test.want)
			}
		})
	}
}
