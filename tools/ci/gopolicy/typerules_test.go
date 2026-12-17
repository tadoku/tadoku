package main

import "testing"

func TestAnalyzeTypeRules(t *testing.T) {
	const postgresImport = "\t\"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres\"\n"
	const s2sImport = "\t\"github.com/tadoku/tadoku/services/common/client/s2s\"\n"
	runRuleCases(t, []ruleCase{
		{
			name: "zero transaction contexts",
			path: api + "app/api/x.go",
			source: "package api\n\nimport (\n" + postgresImport + ")\n\n" +
				"var global postgres.TxContext\n\n" +
				"func f() {\n\tvar tx postgres.TxContext\n" +
				"\tuse(tx, postgres.TxContext{}, new(postgres.TxContext))\n}\n",
			want: []string{"tx-context-zero", "tx-context-zero", "tx-context-zero", "tx-context-zero"},
		},
		{
			name: "zero transaction contexts in named results and struct fields",
			path: api + "app/api/x.go",
			source: "package api\n\nimport (\n" + postgresImport + ")\n\n" +
				"type holder struct {\n\ttx postgres.TxContext\n}\n\n" +
				"func f() (tx postgres.TxContext) {\n\treturn\n}\n",
			want: []string{"tx-context-zero", "tx-context-zero"},
		},
		{
			name: "zero transaction context in a test",
			path: api + "features/jobqueue/jobqueue_repository_test.go",
			source: "package jobqueue\n\nimport (\n" + postgresImport + ")\n\n" +
				"func TestX() {\n\tvar ended postgres.TxContext\n\tuse(ended)\n}\n",
			want: []string{"tx-context-zero"},
		},
		{
			name: "transaction contexts from RunInTransaction and the validation test",
			path: api + "app/api/x.go",
			source: "package api\n\nimport (\n" + postgresImport + ")\n\n" +
				"func f(ctx postgres.TxContext) postgres.TxContext {\n\tnext := ctx\n" +
				"\tvar kept postgres.TxContext = ctx\n\treturn kept\n}\n",
		},
		{
			name: "the validation test and the postgres package",
			path: api + "features/jobqueue/jobqueue_service_test.go",
			source: "package jobqueue\n\nimport (\n" + postgresImport + ")\n\n" +
				"func TestX() {\n\tvar tx postgres.TxContext\n\tuse(tx, postgres.TxContext{})\n}\n",
		},
		{
			name:   "the postgres package builds its own",
			path:   api + "infra/postgres/transaction.go",
			source: "package postgres\n\nfunc f() TxContext { return TxContext{} }\n",
		},
		{
			name: "revealed secrets outside the provider packages",
			path: api + "cmd/tadoku-api/main.go",
			source: "package main\n\nfunc f() {\n\topen(cfg.Postgres.URL().Reveal())\n" +
				"\tsend(cfg.Password.Reveal())\n}\n",
			want: []string{"secret-reveal", "secret-reveal"},
		},
		{
			name:   "revealed secret in a common command",
			path:   "services/common/other/main.go",
			source: "package main\n\nfunc f() { open(url.Reveal()) }\n",
			want:   []string{"secret-reveal"},
		},
		{
			name: "the Discord webhook reveals its URL only to url.Parse and the request",
			path: api + "infra/discord/discord.go",
			source: "package discord\n\nimport (\n\t\"net/http\"\n\t\"net/url\"\n)\n\n" +
				"func f(hook Secret) {\n\t_, _ = url.Parse(hook.Reveal())\n" +
				"\t_, _ = http.NewRequestWithContext(ctx, http.MethodPost, hook.Reveal(), nil)\n" +
				"\tsend(hook.Reveal())\n}\n",
			want: []string{"secret-reveal"},
		},
		{
			name: "the pool reveals its URL",
			path: api + "infra/postgres/pool.go",
			source: "package postgres\n\nimport \"github.com/jackc/pgx/v5/pgxpool\"\n\n" +
				"func Open(url Secret) { _, _ = pgxpool.ParseConfig(url.Reveal()) }\n",
		},
		{
			name: "a provider logging or formatting the plaintext",
			path: api + "infra/postgres/pool.go",
			source: "package postgres\n\nimport (\n\t\"fmt\"\n\t\"log/slog\"\n)\n\n" +
				"func Open(ctx context.Context, url Secret) error {\n" +
				"\tslog.InfoContext(ctx, \"open\", \"url\", url.Reveal())\n" +
				"\treturn fmt.Errorf(\"open %s\", url.Reveal())\n}\n",
			want: []string{"secret-reveal", "secret-reveal"},
		},
		{
			name: "a provider keeping the plaintext in a variable",
			path: api + "infra/postgres/pool.go",
			source: "package postgres\n\nfunc Open(ctx context.Context, url Secret) {\n\traw := url.Reveal()\n" +
				"\tslog.InfoContext(ctx, \"open\", \"url\", raw)\n}\n",
			want: []string{"secret-reveal"},
		},
		{
			name: "a provider keeping the trimmed plaintext",
			path: api + "infra/smtp/smtp.go",
			source: "package smtp\n\nimport \"strings\"\n\n" +
				"func dial(ctx context.Context, cfg Config) {\n\tp := strings.TrimSpace(cfg.Password.Reveal())\n" +
				"\tslog.InfoContext(ctx, \"dial\", \"password\", p)\n}\n",
			want: []string{"secret-reveal"},
		},
		{
			name:   "a Reveal method value",
			path:   api + "cmd/tadoku-api/main.go",
			source: "package main\n\nfunc f() { use(cfg.Password.Reveal) }\n",
			want:   []string{"secret-reveal"},
		},
		{
			name: "a provider writing the plaintext somewhere else",
			path: api + "infra/smtp/smtp.go",
			source: "package smtp\n\nimport \"io\"\n\n" +
				"func dial(w io.Writer, cfg Config) { _, _ = io.WriteString(w, cfg.Password.Reveal()) }\n",
			want: []string{"secret-reveal"},
		},
		{
			name: "SMTP reveals its password",
			path: api + "infra/smtp/smtp.go",
			source: "package smtp\n\nimport (\n\tstdsmtp \"net/smtp\"\n\t\"strings\"\n)\n\n" +
				"func dial(cfg Config) {\n\t_ = strings.TrimSpace(cfg.Password.Reveal()) == \"\"\n" +
				"\t_ = stdsmtp.PlainAuth(\"\", cfg.Username, cfg.Password.Reveal(), host)\n}\n",
		},
		{
			name:   "the migration tools reveal the database URL",
			path:   "services/common/migrate-runner/main.go",
			source: "package main\n\nfunc f() { factory(source, databaseURL.Reveal()) }\n",
		},
		{
			name:   "postgresconfig builds URLs and tests compare",
			path:   "services/common/postgresconfig/config.go",
			source: "package postgresconfig\n\nfunc (c Config) URL() { user(c.Password.Reveal()) }\n",
		},
		{
			name:   "a test reads the plaintext",
			path:   api + "cmd/tadoku-worker/main_test.go",
			source: "package main\n\nfunc TestX() { check(cfg.Email.Password.Reveal()) }\n",
		},
		{
			name: "projected token reads outside s2s",
			path: api + "cmd/tadoku-api/main.go",
			source: "package main\n\nimport \"os\"\n\n" +
				"func f() {\n\tos.ReadFile(\"/var/run/secrets/tokens/token\")\n" +
				"\tos.ReadFile(cfg.ServiceAccountTokenPath)\n}\n",
			want: []string{"service-token", "service-token"},
		},
		{
			name: "the token path reaches only s2s",
			path: api + "cmd/tadoku-api/main.go",
			source: "package main\n\nimport (\n" + s2sImport + ")\n\n" +
				"func f() { s2s.NewClient(url, s2s.WithTokenPath(cfg.ServiceAccountTokenPath)) }\n",
		},
		{
			name: "the configuration declares and validates the path",
			path: api + "cmd/tadoku-api/config.go",
			source: "package main\n\nimport \"strings\"\n\ntype config struct {\n" +
				"\tServiceAccountTokenPath string `default:\"/var/run/secrets/tokens/token\"`\n}\n\n" +
				"func (cfg *config) trim() {\n" +
				"\tcfg.ServiceAccountTokenPath = strings.TrimSpace(cfg.ServiceAccountTokenPath)\n" +
				"\tcheck(notBlank(\"ServiceAccountTokenPath\", cfg.ServiceAccountTokenPath))\n}\n",
		},
		{
			name: "the configuration reading the token",
			path: api + "cmd/tadoku-api/config.go",
			source: "package main\n\nimport \"os\"\n\n" +
				"func (cfg *config) token() { _, _ = os.ReadFile(cfg.ServiceAccountTokenPath) }\n\n" +
				"const kubernetes = \"/var/run/secrets/kubernetes.io/serviceaccount/token\"\n",
			want: []string{"service-token", "service-token"},
		},
		{
			name: "the trimmed path read outside the normalization",
			path: api + "cmd/tadoku-api/main.go",
			source: "package main\n\nimport (\n\t\"os\"\n\t\"strings\"\n)\n\n" +
				"func f() { _, _ = os.ReadFile(strings.TrimSpace(cfg.ServiceAccountTokenPath)) }\n",
			want: []string{"service-token"},
		},
		{
			name: "the token path read from the environment",
			path: api + "cmd/tadoku-api/main.go",
			source: "package main\n\nimport \"os\"\n\n" +
				"func f() { _, _ = os.ReadFile(os.Getenv(\"API_SERVICE_ACCOUNT_TOKEN_PATH\")) }\n",
			want: []string{"service-token"},
		},
		{
			name:   "other secret mounts",
			path:   api + "cmd/tadoku-api/main.go",
			source: "package main\n\nconst ca = \"/var/run/secrets/tls/ca.crt\"\n",
		},
		{
			name:   "s2s reads the projected token",
			path:   "services/common/client/s2s/client.go",
			source: "package s2s\n\nconst path = \"/var/run/secrets/tokens/token\"\n",
		},
		{
			name:   "other services present their own token to the Kubernetes API",
			path:   "services/token-reflector/main.go",
			source: "package main\n\nconst path = \"/var/run/secrets/kubernetes.io/serviceaccount/token\"\n",
		},
		{
			name: "feature request fields only the feature sets",
			path: api + "features/logs/domain.go",
			source: "package logs\n\ntype CreateRequest struct {\n\tActor uuid.UUID\n\tActorID uuid.UUID\n" +
				"\tRequesterID uuid.UUID\n" +
				"\tAdminID uuid.UUID\n\tNow time.Time\n\tRecordedAt time.Time\n\tBusinessYear int\n" +
				"\tLanguageCode string\n}\n",
			want: []string{
				"feature-request", "feature-request", "feature-request", "feature-request", "feature-request",
				"feature-request", "feature-request",
			},
		},
		{
			name: "client-set request fields and unexported derived ones",
			path: api + "features/leaderboard/domain.go",
			source: "package leaderboard\n\ntype YearlyRequest struct {\n\tRequest\n\tYear int\n\tUserID uuid.UUID\n" +
				"\tactorID uuid.UUID\n\tnow time.Time\n\tAdminNote string\n}\n\n" +
				"type Entry struct {\n\tActorID uuid.UUID\n}\n",
		},
		{
			name: "goroutines in transactional code",
			path: api + "app/api/x.go",
			source: "package api\n\nimport (\n" + postgresImport + ")\n\n" +
				"func f(ctx context.Context) error {\n" +
				"\treturn postgres.RunInTransaction(ctx, db, func(ctx postgres.TxContext) error {\n" +
				"\t\tgo write(ctx)\n\t\tgroup.Go(func() error { return write(ctx) })\n\t\treturn nil\n\t})\n}\n\n" +
				"func helper(ctx postgres.TxContext) {\n\tgo write(ctx)\n}\n",
			want: []string{"transaction-parallel", "transaction-parallel", "transaction-parallel"},
		},
		{
			name: "goroutines outside a transaction",
			path: api + "app/worker/x.go",
			source: "package worker\n\nimport (\n" + postgresImport + ")\n\n" +
				"func f(ctx context.Context) {\n\tgo run(ctx)\n\tgroup.Go(run)\n" +
				"\t_ = postgres.RunInTransaction(ctx, db, func(ctx postgres.TxContext) error {\n" +
				"\t\treturn router.Go(ctx)\n\t})\n" +
				"\t_ = postgres.RunInTransaction(ctx, db, func(ctx postgres.TxContext) error {\n" +
				"\t\treturn write(ctx)\n\t})\n}\n",
		},
	})
}
