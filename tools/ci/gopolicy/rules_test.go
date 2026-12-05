package main

import (
	"go/parser"
	"go/token"
	"slices"
	"testing"
)

const api = "services/tadoku-api/"

func TestAnalyzeRules(t *testing.T) {
	for _, test := range []struct {
		name   string
		path   string
		source string
		want   []string
	}{
		{
			name:   "domain reads context and the clock",
			path:   api + "domain/logscore/score.go",
			source: "package logscore\n\nimport (\n\t\"context\"\n\t\"os\"\n)\n\nfunc Score(ctx context.Context) string { return os.Getenv(\"x\") }\n",
			want:   []string{"domain-purity", "domain-purity"},
		},
		{
			name:   "domain takes the instant",
			path:   api + "domain/logscore/score.go",
			source: "package logscore\n\nimport \"time\"\n\nfunc Expired(at, end time.Time) bool { return at.After(end) }\n",
		},
		{
			name:   "feature opens a pool",
			path:   api + "features/logs/logs_service.go",
			source: "package logs\n\nimport \"github.com/jackc/pgx/v5/pgxpool\"\n\nvar p, _ = pgxpool.New(nil, \"\")\n",
			want:   []string{"provider-client"},
		},
		{
			name:   "feature opens a valkey client",
			path:   api + "app/api/app.go",
			source: "package api\n\nimport \"github.com/valkey-io/valkey-go\"\n\nvar c, _ = valkey.NewClient(valkey.ClientOption{})\n",
			want:   []string{"provider-client"},
		},
		{
			name:   "infra opens a pool",
			path:   api + "infra/postgres/pool.go",
			source: "package postgres\n\nimport \"github.com/jackc/pgx/v5/pgxpool\"\n\nvar p, _ = pgxpool.NewWithConfig(nil, nil)\n",
		},
		{
			name:   "feature declares a provider script",
			path:   api + "features/leaderboard/leaderboard_cache.go",
			source: "package leaderboard\n\nimport \"github.com/valkey-io/valkey-go\"\n\nvar script = valkey.NewLuaScript(\"return 1\")\n",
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
			name:   "service reads the wall clock",
			path:   api + "features/logs/logs_service.go",
			source: "package logs\n\nimport \"time\"\n\nvar a, b = time.Now(), time.Since(time.Time{})\nvar now = time.Now\n",
			want:   []string{"business-time", "business-time", "business-time"},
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
			name:   "follow-up context without cancel",
			path:   api + "app/worker/runtime.go",
			source: "package worker\n\nimport \"context\"\n\nfunc f(ctx context.Context) context.Context { return context.WithoutCancel(ctx) }\n",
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
				"func (x s) f(logger *slog.Logger) {\n\tlogger.Error(\"a\")\n\tx.logger.Warn(\"b\")\n\tslog.Info(\"c\")\n}\n",
			want: []string{"context-logging", "context-logging", "context-logging"},
		},
		{
			name: "log with the context",
			path: api + "transport/http/authentication.go",
			source: "package http\n\nimport (\n\t\"context\"\n\t\"errors\"\n\t\"log/slog\"\n)\n\n" +
				"func f(ctx context.Context, logger *slog.Logger) error {\n\tlogger.ErrorContext(ctx, \"a\")\n\treturn errors.New(\"x\")\n}\n",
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
				"func f(request request) any {\n\tif request.Body == nil {\n\t\treturn LogCreate400JSONResponse{}\n\t}\n\treturn nil\n}\n",
			want: []string{"absent-body", "absent-body"},
		},
		{
			name: "handler passes an absent body on",
			path: api + "transport/http/log_create.go",
			source: "package http\n\ntype request struct{ Body *int }\n\n" +
				"func f(request request) int {\n\tif request.Body != nil {\n\t\treturn *request.Body\n\t}\n\treturn 0\n}\n",
		},
		{
			name: "session tenant",
			path: api + "infra/postgres/pool.go",
			source: "package postgres\n\nconst a = \"select set_config('tadoku.tenant', $1, false)\"\nconst b = \"SET tadoku.tenant = 'x'\"\n\n" +
				"type c struct{ RuntimeParams map[string]string }\n\nfunc f(x c) { x.RuntimeParams[\"tadoku.tenant\"] = \"x\" }\n",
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
			source: "package logs\n\nimport (\n\t\"github.com/jackc/pgerrcode\"\n\t\"github.com/jackc/pgx/v5/pgconn\"\n)\n\n" +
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
				"type k struct{}\n\nfunc (k) String() string { return \"\" }\n\nfunc f(tenantKey k) { m.WithLabelValues(\"a\", tenantKey.String()) }\n",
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
			source: "package identity\n\nimport (\n\t\"context\"\n\n\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant\"\n)\n\n" +
				"func f(ctx context.Context) context.Context { return tenant.WithKey(ctx, tenant.Production()) }\n",
			want: []string{"constant-tenant"},
		},
		{
			name: "feature uses a parsed tenant",
			path: api + "features/identity/identity_service.go",
			source: "package identity\n\nimport (\n\t\"context\"\n\n\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant\"\n)\n\n" +
				"func f(ctx context.Context, key tenant.Key) context.Context { return tenant.WithKey(ctx, key) }\n",
		},
		{
			name: "error formatted with %v",
			path: api + "infra/fliptmanagement/client.go",
			source: "package fliptmanagement\n\nimport (\n\t\"errors\"\n\t\"fmt\"\n)\n\nvar ErrUnavailable = errors.New(\"flipt down\")\n\n" +
				"func f(err error) error { return fmt.Errorf(\"%w: %v\", ErrUnavailable, err) }\n" +
				"func g() error { return fmt.Errorf(\"not found: %d\", 1) }\n",
			want: []string{"error-wrapping", "error-wrapping"},
		},
		{
			name: "error wrapped with %w",
			path: api + "infra/fliptmanagement/client.go",
			source: "package fliptmanagement\n\nimport \"fmt\"\n\n" +
				"func f(err error, key string) error { return fmt.Errorf(\"read %s: %w\", key, err) }\n",
		},
		{
			name: "computed and sentinel validation errors",
			path: api + "features/logs/domain.go",
			source: "package logs\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/errx\"\n\n" +
				"var ErrBadTitle = errx.NewInvalidInputError(\"bad title\")\n\n" +
				"type ValidationError struct{}\n\nfunc (ValidationError) Error() string { return \"\" }\n",
			want: []string{"validation-error", "validation-error"},
		},
		{
			name:   "worker classification error types",
			path:   api + "app/worker/dispatch.go",
			source: "package worker\n\ntype permanentError struct{}\n\nfunc (*permanentError) Error() string { return \"\" }\n",
		},
		{
			name: "vague validation names",
			path: api + "features/authz/authz_service.go",
			source: "package authz\n\ntype R struct{}\n\n" +
				"func ValidateRole(r R) (R, error) { return r, nil }\nfunc SanitizeRole(r R) R { return r }\nfunc cleanRole(r R) R { return r }\n",
			want: []string{"validation-naming", "validation-naming", "validation-naming"},
		},
		{
			name: "validate and normalize",
			path: api + "features/authz/authz_service.go",
			source: "package authz\n\ntype R struct{}\n\n" +
				"func ValidateRole(r R) error { return nil }\nfunc NormalizeRole(r R) R { return r }\n",
		},
		{
			name:   "domain error outside domain.go",
			path:   api + "features/identity/identity_throttle_store.go",
			source: "package identity\n\nimport \"errors\"\n\nvar errCountersUnavailable = errors.New(\"x\")\n",
			want:   []string{"feature-errors"},
		},
		{
			name: "domain errors in two var blocks",
			path: api + "features/identity/domain.go",
			source: "package identity\n\nimport \"errors\"\n\nvar (\n\tErrA = errors.New(\"a\")\n\tErrB = errors.New(\"b\")\n)\n\n" +
				"var ErrC = errors.New(\"c\")\n",
			want: []string{"feature-errors"},
		},
		{
			name:   "domain errors in one var block",
			path:   api + "features/identity/domain.go",
			source: "package identity\n\nimport \"errors\"\n\nvar (\n\tErrA = errors.New(\"a\")\n\tErrB = errors.New(\"b\")\n)\n\nvar limit = 3\n",
		},
		{
			name:   "database test outside a repository test",
			path:   api + "features/contests/contests_service_test.go",
			source: "package contests\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres\"\n\nvar _ = testpostgres.New\n",
			want:   []string{"database-test"},
		},
		{
			name:   "database test in a topic repository test",
			path:   api + "features/contests/contests_removal_repository_test.go",
			source: "package contests\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres\"\n\nvar _ = testpostgres.New\n",
		},
		{
			name: "feature repeats the ban gate",
			path: api + "features/profile/profile_service.go",
			source: "package profile\n\nimport (\n\t\"context\"\n\n\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n)\n\n" +
				"func f(ctx context.Context) bool { return permissions.IsBanned(ctx) }\n",
			want: []string{"ban-gate"},
		},
		{
			name:   "ban middleware",
			path:   api + "transport/http/banned_users.go",
			source: "package http\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\nvar _ permissions.Admission\n",
		},
		{
			name: "feature holds the permission runtime",
			path: api + "features/contests/contests_service.go",
			source: "package contests\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"type Service struct{ checker *permissions.Checker }\n\nfunc New(r *permissions.Relationships) {}\n",
			want: []string{"permission-runtime", "permission-runtime"},
		},
		{
			name: "authz holds the permission runtime",
			path: api + "features/authz/roles.go",
			source: "package authz\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"type Roles struct{ checker *permissions.Checker }\n",
		},
		{
			name:   "application builds a job payload",
			path:   api + "app/api/account_deletion.go",
			source: "package api\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs\"\n\nvar _ = jobs.DeleteAccountV1{}\n",
			want:   []string{"job-construction"},
		},
		{
			name:   "application passes a job through",
			path:   api + "app/api/account_deletion.go",
			source: "package api\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs\"\n\nfunc f(j jobs.DeleteAccountV1) any { return j }\n",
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
			source: "package contests\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"var ns = permissions.MustDefine(\"contest\", nil, nil)\n\nfunc f() { _ = ns.MustPermit(\"edit\") }\n",
			want: []string{"permission-vocabulary", "permission-vocabulary"},
		},
		{
			name: "permission vocabulary in the permissions file",
			path: api + "features/contests/contests_permissions.go",
			source: "package contests\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions\"\n\n" +
				"var ns = permissions.MustDefine(\"contest\", nil, nil)\n\nvar edit = ns.MustPermit(\"edit\")\n",
		},
		{
			name: "single checks in a loop",
			path: api + "app/api/contests.go",
			source: "package api\n\ntype c struct{}\n\nfunc (c) Allowed(int) bool { return true }\n\n" +
				"type a struct{ checker c }\n\nfunc (x a) f(ids []int) {\n\tfor _, id := range ids {\n\t\t_ = x.checker.Allowed(id)\n\t}\n}\n",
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
			name:   "replaceable clock in a shared package",
			path:   "services/common/client/s2s/client.go",
			source: "package s2s\n\nimport \"time\"\n\ntype c struct{ now func() time.Time }\n\nvar d = c{now: time.Now}\n",
		},
		{
			name: "test checks",
			path: api + "features/logs/logs_repository_test.go",
			source: "package logs\n\nimport (\n\t\"io\"\n\t\"reflect\"\n\t\"testing\"\n)\n\nvar ErrX error\n\n" +
				"func TestX(t *testing.T) {\n\tvar c io.Closer\n\tdefer c.Close()\n\tvar err error\n" +
				"\tif err == ErrX {\n\t}\n\t_ = reflect.DeepEqual(err, ErrX)\n}\n",
			want: []string{"test-checks", "test-checks", "test-checks"},
		},
		{
			name: "test cleanup and errors.Is",
			path: api + "features/logs/logs_repository_test.go",
			source: "package logs\n\nimport (\n\t\"errors\"\n\t\"io\"\n\t\"testing\"\n)\n\nvar ErrX error\n\n" +
				"func TestX(t *testing.T) {\n\tvar c io.Closer\n\tt.Cleanup(func() { _ = c.Close() })\n\tvar err error\n" +
				"\tif errors.Is(err, ErrX) || err == nil {\n\t}\n}\n",
		},
		{
			name:   "application test selector",
			path:   api + "e2e/api_test.go",
			source: "package e2e\n\nimport (\n\t\"flag\"\n\t\"os\"\n)\n\nvar only = flag.String(\"only\", \"\", \"\")\nvar shard = os.Getenv(\"TEST_SHARD_INDEX\")\n",
			want:   []string{"test-selector", "test-selector"},
		},
		{
			name:   "shard to valkey database mapping",
			path:   api + "internal/testvalkey/valkey_test.go",
			source: "package testvalkey\n\nimport \"os\"\n\nvar shard = os.Getenv(\"TEST_SHARD_INDEX\")\n",
		},
		{
			name: "test helper bound to testing",
			path: api + "internal/testpostgres/database.go",
			source: "package testpostgres\n\nimport \"testing\"\n\ntype Database struct{}\n\n" +
				"func New(t testing.TB) *Database { return nil }\n",
			want: []string{"test-helper", "test-helper"},
		},
		{
			name: "test helper with context and error",
			path: api + "internal/testpostgres/database.go",
			source: "package testpostgres\n\nimport \"context\"\n\ntype Database struct{}\n\n" +
				"func New(ctx context.Context) (*Database, error) { return nil, nil }\n",
		},
		{
			name: "new database per property case",
			path: api + "features/logs/logs_property_repository_test.go",
			source: "package logs\n\nimport (\n\t\"testing\"\n\n\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres\"\n\t\"pgregory.net/rapid\"\n)\n\n" +
				"func TestP(t *testing.T) {\n\trapid.Check(t, func(r *rapid.T) {\n\t\t_, _ = testpostgres.New(t.Context())\n\t})\n}\n",
			want: []string{"property-database"},
		},
		{
			name: "one database per property",
			path: api + "features/logs/logs_property_repository_test.go",
			source: "package logs\n\nimport (\n\t\"testing\"\n\n\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres\"\n\t\"pgregory.net/rapid\"\n)\n\n" +
				"func TestP(t *testing.T) {\n\tdb, _ := testpostgres.New(t.Context())\n\trapid.Check(t, func(r *rapid.T) {\n\t\t_ = db\n\t})\n}\n",
		},
		{
			name: "suite-wide clock",
			path: api + "e2e/main_test.go",
			source: "package e2e\n\nimport (\n\t\"os\"\n\t\"testing\"\n\t\"time\"\n\n\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/timex\"\n)\n\n" +
				"func TestMain(m *testing.M) { timex.TheWorld(time.Time{}, func() { os.Exit(m.Run()) }) }\n",
			want: []string{"suite-clock"},
		},
		{
			name: "request clock",
			path: api + "e2e/golden_test.go",
			source: "package e2e\n\nimport (\n\t\"time\"\n\n\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/timex\"\n)\n\n" +
				"func serve(fn func()) { timex.TheWorld(time.Time{}, fn) }\n",
		},
		{
			name: "scenario before t.Parallel",
			path: api + "e2e/logs_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc newScenario(t *testing.T) {}\n\n" +
				"func TestX(t *testing.T) {\n\tnewScenario(t)\n\tt.Parallel()\n}\n",
			want: []string{"scenario-parallel"},
		},
		{
			name: "scenario after t.Parallel",
			path: api + "e2e/logs_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc newScenario(t *testing.T) {}\n\n" +
				"func TestX(t *testing.T) {\n\tt.Parallel()\n\tnewScenario(t)\n}\n",
		},
		{
			name: "parallel scenario steps",
			path: api + "e2e/logs_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc newScenario(t *testing.T) {}\n\n" +
				"func TestX(t *testing.T) {\n\tnewScenario(t)\n\tt.Run(\"a\", func(t *testing.T) {\n\t\tt.Parallel()\n\t})\n}\n",
			want: []string{"scenario-parallel"},
		},
		{
			name: "overlapping scenarios",
			path: api + "e2e/logs_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc newScenario(t *testing.T) {}\nfunc meetScenario(t *testing.T) {}\n\n" +
				"func TestX(t *testing.T) {\n\tnewScenario(t)\n\tt.Run(\"a\", func(t *testing.T) {\n\t\tt.Parallel()\n\t\tmeetScenario(t)\n\t})\n}\n",
		},
		{
			name: "independent parallel subtests",
			path: api + "e2e/routing_test.go",
			source: "package e2e\n\nimport \"testing\"\n\n" +
				"func TestX(t *testing.T) {\n\tt.Run(\"a\", func(t *testing.T) {\n\t\tt.Parallel()\n\t})\n}\n",
		},
		{
			name: "parallel subtests with their own scenarios",
			path: api + "e2e/scenario_canary_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc newScenario(t *testing.T) {}\n\n" +
				"func TestX(t *testing.T) {\n\tt.Run(\"a\", func(t *testing.T) {\n\t\tt.Parallel()\n\t\tnewScenario(t)\n\t})\n" +
				"\tt.Run(\"b\", func(t *testing.T) {\n\t\tt.Parallel()\n\t\tnewScenario(t)\n\t})\n}\n",
		},
		{
			name:   "journey outside the journeys file",
			path:   api + "e2e/logs_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc runJourney(*testing.T, any) {}\n\nfunc TestX(t *testing.T) { runJourney(t, nil) }\n",
			want:   []string{"journey-file"},
		},
		{
			name:   "journey in the journeys file",
			path:   api + "e2e/logs_journeys_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc runJourney(*testing.T, any) {}\n\nfunc TestX(t *testing.T) { runJourney(t, nil) }\n",
		},
	} {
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
