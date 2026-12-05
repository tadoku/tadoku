package main

import (
	"go/parser"
	"go/token"
	"slices"
	"testing"
)

const api = "services/tadoku-api/"

type ruleCase struct {
	name   string
	path   string
	source string
	want   []string
}

func TestAnalyzeRules(t *testing.T) {
	runRuleCases(t, []ruleCase{
		{
			name: "domain reads context and the clock",
			path: api + "domain/logscore/score.go",
			source: "package logscore\n\nimport (\n\t\"context\"\n\t\"os\"\n)\n\n" +
				"func Score(ctx context.Context) string { return os.Getenv(\"x\") }\n",
			want: []string{"domain-purity", "domain-purity"},
		},
		{
			name: "domain takes the instant",
			path: api + "domain/logscore/score.go",
			source: "package logscore\n\nimport \"time\"\n\n" +
				"func Expired(at, end time.Time) bool { return at.After(end) }\n",
		},
		{
			name:   "feature opens a pool",
			path:   api + "features/logs/logs_service.go",
			source: "package logs\n\nimport \"github.com/jackc/pgx/v5/pgxpool\"\n\nvar p, _ = pgxpool.New(nil, \"\")\n",
			want:   []string{"provider-client"},
		},
		{
			name: "feature opens a valkey client",
			path: api + "app/api/app.go",
			source: "package api\n\nimport \"github.com/valkey-io/valkey-go\"\n\n" +
				"var c, _ = valkey.NewClient(valkey.ClientOption{})\n",
			want: []string{"provider-client"},
		},
		{
			name: "infra opens a pool",
			path: api + "infra/postgres/pool.go",
			source: "package postgres\n\nimport \"github.com/jackc/pgx/v5/pgxpool\"\n\n" +
				"var p, _ = pgxpool.NewWithConfig(nil, nil)\n",
		},
		{
			name: "feature declares a provider script",
			path: api + "features/leaderboard/leaderboard_cache.go",
			source: "package leaderboard\n\nimport \"github.com/valkey-io/valkey-go\"\n\n" +
				"var script = valkey.NewLuaScript(\"return 1\")\n",
		},
		{
			name:   "cleanup operation",
			path:   api + "features/jobqueue/jobqueue_service.go",
			source: "package jobqueue\n\nfunc CleanupCompleted() int { return 0 }\n",
		},
		{
			name: "golden update flag and handler-scoped close",
			path: api + "e2e/golden_test.go",
			source: "package e2e\n\nimport (\n\t\"flag\"\n\t\"net/http\"\n\t\"testing\"\n)\n\n" +
				"var update = flag.Bool(\"update-goldens\", false, \"\")\n\n" +
				"func TestMain(m *testing.M) { flag.Parse() }\n\n" +
				"func TestX(t *testing.T) {\n\tvar response *http.Response\n\tdefer response.Body.Close()\n}\n\n" +
				"func read(rows interface{ Close() }) { defer rows.Close() }\n",
		},
		{
			name:   "application allocates an ID",
			path:   api + "app/api/contests.go",
			source: "package api\n\nimport \"" + module + "internal/uuidx\"\n\nvar id = uuidx.New(nil)\n",
			want:   []string{"id-allocation"},
		},
		{
			name:   "feature allocates an ID",
			path:   api + "features/contests/contests_service.go",
			source: "package contests\n\nimport \"" + module + "internal/uuidx\"\n\nvar id = uuidx.New(nil)\n",
		},
		{
			name:   "pool types outside infra",
			path:   api + "features/logs/logs_repository.go",
			source: "package logs\n\nimport \"github.com/jackc/pgx/v5/pgxpool\"\n\nvar p *pgxpool.Pool\n",
		},
		{
			name: "service reads the wall clock",
			path: api + "features/logs/logs_service.go",
			source: "package logs\n\nimport \"time\"\n\nvar a, b = time.Now(), time.Since(time.Time{})\n" +
				"var now = time.Now\n",
			want: []string{"business-time", "business-time", "business-time"},
		},
		{
			name:   "request latency reads real time",
			path:   api + "transport/http/observability.go",
			source: "package http\n\nimport \"time\"\n\nvar started = time.Now()\n",
		},
		{
			name:   "infrastructure reads real time",
			path:   api + "infra/valkey/client.go",
			source: "package valkey\n\nimport \"time\"\n\nvar started = time.Now()\n",
		},
		{
			name:   "tests read the wall clock",
			path:   api + "features/logs/logs_service_test.go",
			source: "package logs\n\nimport \"time\"\n\nvar started = time.Now()\n",
		},
		{
			name: "follow-up context from background",
			path: api + "app/worker/runtime.go",
			source: "package worker\n\nimport \"context\"\n\n" +
				"func f() { _ = context.Background(); _ = context.TODO() }\n",
			want: []string{"context-background", "context-background"},
		},
		{
			name:   "composition root starts from background",
			path:   api + "cmd/tadoku-api/main.go",
			source: "package main\n\nimport \"context\"\n\nvar ctx = context.Background()\n",
		},
		{
			name: "follow-up context without cancel",
			path: api + "app/worker/runtime.go",
			source: "package worker\n\nimport \"context\"\n\n" +
				"func f(ctx context.Context) context.Context { return context.WithoutCancel(ctx) }\n",
		},
		{
			name:   "math rand for a token",
			path:   api + "features/identity/identity_tokens.go",
			source: "package identity\n\nimport \"math/rand/v2\"\n\nvar n = rand.Int()\n",
			want:   []string{"math-rand"},
		},
		{
			name:   "math rand for worker jitter",
			path:   api + "app/worker/runtime.go",
			source: "package worker\n\nimport \"math/rand/v2\"\n\nvar n = rand.Int()\n",
		},
		{
			name: "log without the context",
			path: api + "transport/http/authentication.go",
			source: "package http\n\nimport \"log/slog\"\n\ntype s struct{ logger *slog.Logger }\n\n" +
				"func (x s) f(logger *slog.Logger) {\n\tlogger.Error(\"a\")\n\tx.logger.Warn(\"b\")\n" +
				"\tslog.Info(\"c\")\n}\n\ntype l struct{ log *slog.Logger }\n\nfunc (x l) g() { x.log.Info(\"d\") }\n",
			want: []string{"context-logging", "context-logging", "context-logging", "context-logging"},
		},
		{
			name: "log with the context",
			path: api + "transport/http/authentication.go",
			source: "package http\n\nimport (\n\t\"context\"\n\t\"errors\"\n\t\"log/slog\"\n)\n\n" +
				"func f(ctx context.Context, logger *slog.Logger) error {\n\tlogger.ErrorContext(ctx, \"a\")\n" +
				"\treturn errors.New(\"x\")\n}\n",
		},
		{
			name:   "startup logging in the composition root",
			path:   api + "cmd/tadoku-api/main.go",
			source: "package main\n\nimport \"log/slog\"\n\nfunc f(logger *slog.Logger) { logger.Info(\"started\") }\n",
		},
		{
			name: "endpoint replaces the body and parses forms",
			path: api + "transport/http/log_create.go",
			source: "package http\n\nimport (\n\t\"encoding/xml\"\n\t\"net/http\"\n)\n\nvar _ = xml.Marshal\n\n" +
				"func f(r *http.Request) {\n\tr.Body = nil\n\t_ = r.ParseForm()\n\t_ = r.FormValue(\"a\")\n}\n",
			want: []string{"request-body", "request-body", "request-body", "request-body"},
		},
		{
			name:   "body limit wraps the body",
			path:   api + "transport/http/request_body_limit.go",
			source: "package http\n\nimport \"net/http\"\n\nfunc f(r *http.Request) { r.Body = nil }\n",
		},
		{
			name: "handler rejects an absent body",
			path: api + "transport/http/log_create.go",
			source: "package http\n\ntype request struct{ Body *int }\ntype LogCreate400JSONResponse struct{}\n\n" +
				"func f(request request) any {\n\tif request.Body == nil {\n\t\treturn LogCreate400JSONResponse{}\n" +
				"\t}\n\treturn nil\n}\n",
			want: []string{"absent-body", "absent-body"},
		},
		{
			name: "handler rejects an absent body with an error",
			path: api + "transport/http/log_create.go",
			source: "package http\n\nimport \"errors\"\n\ntype request struct{ Body *int }\n\n" +
				"func f(request request) error {\n\tif request.Body == nil {\n" +
				"\t\treturn errors.New(\"body required\")\n\t}\n\treturn nil\n}\n",
			want: []string{"absent-body"},
		},
		{
			name: "handler calls the application with zero values",
			path: api + "transport/http/log_create.go",
			source: "package http\n\ntype request struct{ Body *int }\n\nfunc create(int) error { return nil }\n\n" +
				"func f(request request) error {\n\tif request.Body == nil {\n\t\treturn create(0)\n\t}\n" +
				"\treturn create(*request.Body)\n}\n",
		},
		{
			name: "handler passes an absent body on",
			path: api + "transport/http/log_create.go",
			source: "package http\n\ntype request struct{ Body *int }\n\n" +
				"func f(request request) int {\n\tif request.Body != nil {\n\t\treturn *request.Body\n\t}\n" +
				"\treturn 0\n}\n",
		},
		{
			name:   "dynamic session setting",
			path:   api + "infra/postgres/transaction.go",
			source: "package postgres\n\nvar q = \"select set_config($1, $2, false)\"\n",
			want:   []string{"session-tenant"},
		},
		{
			name: "feature opens a pool through infra",
			path: api + "features/logs/logs_service.go",
			source: "package logs\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres\"\n\n" +
				"var _, _ = postgres.Open(nil, \"\", 1)\n",
			want: []string{"provider-client"},
		},
		{
			name:   "feature evaluates a flag",
			path:   api + "features/logs/logs_service.go",
			source: "package logs\n\nimport _ \"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags\"\n",
			want:   []string{"feature-flags"},
		},
		{
			name: "session tenant",
			path: api + "infra/postgres/pool.go",
			source: "package postgres\n\nconst a = \"select set_config('tadoku.tenant', $1, false)\"\n" +
				"const b = \"SET tadoku.tenant = 'x'\"\n\n" +
				"type c struct{ RuntimeParams map[string]string }\n\n" +
				"func f(x c) { x.RuntimeParams[\"tadoku.tenant\"] = \"x\" }\n",
			want: []string{"session-tenant", "session-tenant", "session-tenant"},
		},
		{
			name:   "transaction tenant",
			path:   api + "infra/postgres/executor.go",
			source: "package postgres\n\nconst a = \"select set_config('tadoku.tenant', $1, true)\"\n",
		},
		{
			name: "application interprets no rows",
			path: api + "app/api/contests.go",
			source: "package api\n\nimport (\n\t\"errors\"\n\n\t\"github.com/jackc/pgx/v5\"\n)\n\n" +
				"func f(err error) bool { return errors.Is(err, pgx.ErrNoRows) }\n",
			want: []string{"no-rows"},
		},
		{
			name: "query owner translates no rows",
			path: api + "features/logs/logs_repository.go",
			source: "package logs\n\nimport (\n\t\"errors\"\n\n\t\"github.com/jackc/pgx/v5\"\n\t" +
				"queries \"github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/logs\"\n)\n\n" +
				"var _ queries.Log\n\nfunc f(err error) bool { return errors.Is(err, pgx.ErrNoRows) }\n",
		},
		{
			name: "service reads a sqlstate",
			path: api + "features/logs/logs_service.go",
			source: "package logs\n\nimport (\n\t\"github.com/jackc/pgerrcode\"\n" +
				"\t\"github.com/jackc/pgx/v5/pgconn\"\n)\n\n" +
				"var _ *pgconn.PgError\nvar _ = pgerrcode.UniqueViolation\n",
			want: []string{"sqlstate", "sqlstate"},
		},
		{
			name:   "postgres package reads a sqlstate",
			path:   api + "infra/postgres/errors.go",
			source: "package postgres\n\nimport \"github.com/jackc/pgx/v5/pgconn\"\n\nvar _ *pgconn.PgError\n",
		},
		{
			name: "tenant key as a metric label",
			path: api + "infra/observability/metrics.go",
			source: "package observability\n\nimport \"github.com/prometheus/client_golang/prometheus\"\n\n" +
				"var m = prometheus.NewCounterVec(prometheus.CounterOpts{}, []string{\"route\", \"tenant\"})\n\n" +
				"type k struct{}\n\nfunc (k) String() string { return \"\" }\n\n" +
				"func f(tenantKey k) { m.WithLabelValues(\"a\", tenantKey.String()) }\n",
			want: []string{"metric-tenant", "metric-tenant"},
		},
		{
			name: "tenant kind as a metric label",
			path: api + "infra/observability/metrics.go",
			source: "package observability\n\nimport \"github.com/prometheus/client_golang/prometheus\"\n\n" +
				"var m = prometheus.NewCounterVec(prometheus.CounterOpts{}, []string{\"route\", \"tenant_kind\"})\n",
		},
		{
			name: "feature defaults the tenant",
			path: api + "features/identity/identity_service.go",
			source: "package identity\n\nimport (\n\t\"context\"\n\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant\"\n)\n\n" +
				"func f(ctx context.Context) context.Context { return tenant.WithKey(ctx, tenant.Production()) }\n",
			want: []string{"constant-tenant"},
		},
		{
			name: "feature uses a parsed tenant",
			path: api + "features/identity/identity_service.go",
			source: "package identity\n\nimport (\n\t\"context\"\n\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant\"\n)\n\n" +
				"func f(ctx context.Context, key tenant.Key) context.Context { return tenant.WithKey(ctx, key) }\n",
		},
		{
			name: "database test outside a repository test",
			path: api + "features/contests/contests_service_test.go",
			source: "package contests\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres\"\n\n" +
				"var _ = testpostgres.New\n",
			want: []string{"database-test"},
		},
		{
			name: "database test in a topic repository test",
			path: api + "features/contests/contests_removal_repository_test.go",
			source: "package contests\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres\"\n\n" +
				"var _ = testpostgres.New\n",
		},
		{
			name: "feature repeats the ban gate",
			path: api + "features/profile/profile_service.go",
			source: "package profile\n\nimport (\n\t\"context\"\n\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n)\n\n" +
				"func f(ctx context.Context) bool { return permissions.IsBanned(ctx) }\n",
			want: []string{"ban-gate"},
		},
		{
			name: "ban middleware",
			path: api + "transport/http/banned_users.go",
			source: "package http\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n" +
				"\nvar _ permissions.Admission\n",
		},
		{
			name: "feature holds the permission runtime",
			path: api + "features/contests/contests_service.go",
			source: "package contests\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"type Service struct{ checker *permissions.Checker }\n\nfunc New(r *permissions.Relationships) {}\n",
			want: []string{"permission-runtime", "permission-runtime"},
		},
		{
			name: "authz holds the permission runtime",
			path: api + "features/authz/roles.go",
			source: "package authz\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n" +
				"\n" +
				"type Roles struct{ checker *permissions.Checker }\n",
		},
		{
			name: "application builds a job payload",
			path: api + "app/api/account_deletion.go",
			source: "package api\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs\"\n\n" +
				"var _ = jobs.DeleteAccountV1{}\n",
			want: []string{"job-construction"},
		},
		{
			name: "application passes a job through",
			path: api + "app/api/account_deletion.go",
			source: "package api\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs\"\n\n" +
				"func f(j jobs.DeleteAccountV1) any { return j }\n",
		},
		{
			name: "feature enqueues both job versions",
			path: api + "features/logs/logs_service.go",
			source: "package logs\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs\"\n\n" +
				"func f() []any { return []any{jobs.SendEmailV1{}, jobs.SendEmailV2{}} }\n",
			want: []string{"job-versions"},
		},
		{
			name: "feature enqueues one job version",
			path: api + "features/logs/logs_service.go",
			source: "package logs\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs\"\n\n" +
				"func f() []any { return []any{jobs.SendEmailV2{}, jobs.DeleteAccountV1{}} }\n",
		},
		{
			name:   "token parsing outside authentication",
			path:   api + "app/api/identity.go",
			source: "package api\n\nimport \"github.com/golang-jwt/jwt/v4\"\n\nvar _ jwt.Claims\n",
			want:   []string{"jwt-parse"},
		},
		{
			name:   "token parsing in authentication",
			path:   api + "transport/http/authentication.go",
			source: "package http\n\nimport \"github.com/golang-jwt/jwt/v4\"\n\nvar _ jwt.Claims\n",
		},
		{
			name: "permission vocabulary spelled outside the permissions file",
			path: api + "features/contests/contests_service.go",
			source: "package contests\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"var ns = permissions.MustDefine(\"contest\", nil, nil)\n\nfunc f() { _ = ns.MustPermit(\"edit\") }\n",
			want: []string{"permission-vocabulary", "permission-vocabulary"},
		},
		{
			name: "permission handle used at the call site",
			path: api + "app/api/contests.go",
			source: "package api\n\ntype permit struct{}\n\nfunc (permit) On(string) int { return 0 }\n\n" +
				"var editPermit permit\n\nfunc f(id string) int { return editPermit.On(id) }\n",
			want: []string{"permission-vocabulary"},
		},
		{
			name: "exported permission helper takes a string",
			path: api + "features/contests/contests_permissions.go",
			source: "package contests\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"var ns = permissions.MustDefine(\"contest\", nil, nil)\n\n" +
				"var edit = ns.MustSetRelationOf(\"edit\", nil)\n\n" +
				"func EditRelationship(id string) int { return 0 }\n",
			want: []string{"permission-vocabulary"},
		},
		{
			name: "permission vocabulary in the permissions file",
			path: api + "features/contests/contests_permissions.go",
			source: "package contests\n\n" +
				"import \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"var ns = permissions.MustDefine(\"contest\", nil, nil)\n\nvar edit = ns.MustPermit(\"edit\")\n\n" +
				"type ContestID string\n\nfunc EditPermission(id ContestID) int { return 0 }\n",
		},
		{
			name: "single checks in a loop",
			path: api + "app/api/contests.go",
			source: "package api\n\ntype c struct{}\n\nfunc (c) Allowed(int) bool { return true }\n\n" +
				"type a struct{ checker c }\n\nfunc (x a) f(ids []int) {\n\tfor _, id := range ids {\n" +
				"\t\t_ = x.checker.Allowed(id)\n\t}\n}\n",
			want: []string{"check-in-loop"},
		},
		{
			name: "application requires in a loop",
			path: api + "app/api/contests.go",
			source: "package api\n\ntype p struct{}\n\nfunc (p) Require(int) error { return nil }\n\n" +
				"type a struct{ permissions p }\n\nfunc (x a) f(ids []int) {\n\tfor _, id := range ids {\n" +
				"\t\t_ = x.permissions.Require(id)\n\t}\n}\n",
			want: []string{"check-in-loop"},
		},
		{
			name: "batched check",
			path: api + "app/api/contests.go",
			source: "package api\n\ntype c struct{}\n\nfunc (c) AllowedEach(...int) bool { return true }\n\n" +
				"type a struct{ checker c }\n\nfunc (x a) f(ids []int) {\n\t_ = x.checker.AllowedEach(ids...)\n}\n",
		},
		{
			name:   "assertion framework",
			path:   "services/image-webhook-gateway/main_test.go",
			source: "package main\n\nimport \"github.com/stretchr/testify/require\"\n\nvar _ = require.NoError\n",
			want:   []string{"assertion-framework"},
		},
		{
			name:   "wall clock call in a shared package",
			path:   "services/common/client/s2s/client.go",
			source: "package s2s\n\nimport \"time\"\n\nvar started = time.Now()\n",
			want:   []string{"real-time"},
		},
		{
			name: "replaceable clock in a shared package",
			path: "services/common/client/s2s/client.go",
			source: "package s2s\n\nimport \"time\"\n\ntype c struct{ now func() time.Time }\n\n" +
				"var d = c{now: time.Now}\n",
		},
	})
}

func runRuleCases(t *testing.T, cases []ruleCase) {
	t.Helper()
	for _, test := range cases {
		t.Run(test.name, func(t *testing.T) {
			file, err := parser.ParseFile(token.NewFileSet(), test.path, test.source, 0)
			if err != nil {
				t.Fatal(err)
			}

			var got []string
			for _, f := range analyzeRules(test.path, file) {
				got = append(got, f.rule)
			}

			if !slices.Equal(got, test.want) {
				t.Errorf("rules = %q, want %q", got, test.want)
			}
		})
	}
}
