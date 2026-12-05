package main

import "testing"

func TestAnalyzeBubblesOutsideE2E(t *testing.T) {
	runRuleCases(t, []ruleCase{
		{
			name: "a repository test sharing a pool with its bubble",
			path: api + "features/logs/logs_repository_test.go",
			source: "package logs\n\nimport (\n\t\"testing\"\n\t\"testing/synctest\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\tdb := newDatabase(t)\n\tpool := db.AppPool\n" +
				"\tsynctest.Test(t, func(t *testing.T) {\n\t\tuse(pool)\n\t})\n}\n\n" +
				"func TestY(t *testing.T) {\n\tdatabase := newDatabase(t)\n\tpool := database.AppPool\n" +
				"\tsynctest.Test(t, func(t *testing.T) {\n\t\tuse(pool, database.Pool)\n\t})\n}\n",
			want: []string{"e2e-bubble", "e2e-bubble", "e2e-bubble"},
		},
		{
			name: "an SMTP fixture started inside its bubble",
			path: api + "infra/smtp/smtp_test.go",
			source: "package smtp_test\n\nimport (\n\t\"testing\"\n\t\"testing/synctest\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\tsynctest.Test(t, func(t *testing.T) {\n" +
				"\t\tconfig, _ := startSMTPFixture(t, true)\n\t\tuse(config)\n\t})\n}\n",
			want: []string{"e2e-bubble"},
		},
		{
			name: "an SMTP test listening inside its bubble",
			path: api + "infra/smtp/smtp_test.go",
			source: "package smtp_test\n\nimport (\n\t\"net\"\n\t\"testing\"\n\t\"testing/synctest\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\tsynctest.Test(t, func(t *testing.T) {\n" +
				"\t\tlistener, _ := net.Listen(\"tcp\", \"127.0.0.1:0\")\n\t\tuse(listener)\n\t})\n}\n",
			want: []string{"e2e-bubble"},
		},
		{
			name: "a repository or transport test bubble with its own pool and handler",
			path: api + "features/logs/logs_repository_test.go",
			source: "package logs\n\nimport (\n\t\"testing\"\n\t\"testing/synctest\"\n\n" +
				"\t\"github.com/jackc/pgx/v5/pgxpool\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\tdb := newDatabase(t)\n\tsynctest.Test(t, func(t *testing.T) {\n" +
				"\t\tpool, _ := pgxpool.NewWithConfig(t.Context(), db.AppPool.Config())\n\t\tt.Cleanup(pool.Close)\n" +
				"\t\thandler := newHandler(pool)\n\t\thandler.ServeHTTP(recorder, request)\n\t})\n}\n",
		},
	})
}

func TestAnalyzeHarnessRules(t *testing.T) {
	const header = "package e2e_test\n\nimport (\n\t\"net\"\n\t\"testing\"\n\t\"testing/synctest\"\n\n" +
		"\t\"github.com/golang-jwt/jwt/v4\"\n\t\"github.com/jackc/pgx/v5\"\n\t\"github.com/jackc/pgx/v5/pgxpool\"\n" +
		"\t\"github.com/tadoku/tadoku/services/tadoku-api/app/tenantlifecycle\"\n" +
		"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest\"\n" +
		"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres\"\n" +
		"\tvalkeyinfra \"github.com/tadoku/tadoku/services/tadoku-api/infra/valkey\"\n" +
		"\tvalkeygo \"github.com/valkey-io/valkey-go\"\n)\n\n"
	const path = api + "e2e/x_test.go"
	runRuleCases(t, []ruleCase{
		{
			name: "the owner pool handed to application code",
			path: path,
			source: header + "func TestX(t *testing.T) {\n" +
				"\thandler, _, _ := newTestRouterWithLogger(t.Context(), api.db.Pool, api.db.AppPool, logger)\n" +
				"\tdeps := workerDependencies(t, s.db.Pool)\n\tpool := api.db.Pool\n\tuse(handler, deps, pool)\n}\n",
			want: []string{"e2e-owner-pool", "e2e-owner-pool", "e2e-owner-pool"},
		},
		{
			name: "the owner pool runs fixture SQL",
			path: path,
			source: header + "func TestX(t *testing.T) {\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `delete from tenants`)\n" +
				"\t_ = api.db.Pool.QueryRow(t.Context(), `select 1`).Scan(&one)\n" +
				"\t_ = pgx.BeginTxFunc(t.Context(), api.db.Pool, options, read)\n" +
				"\t_ = resetRelationships(t.Context(), api.db.Pool)\n" +
				"\t_ = checkProductionBaseline(ctx, api.db.Pool)\n" +
				"\t_ = tenantlifecycle.NewApplication(api.db.Pool, cache, management)\n" +
				"\tuse(api.db.AppPool.Config())\n}\n",
		},
		{
			name: "shared pools, routers and listeners inside a synctest bubble",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tsynctest.Test(t, func(t *testing.T) {\n" +
				"\t\tpool, _ := pgxpool.NewWithConfig(t.Context(), api.db.AppPool.Config())\n" +
				"\t\tservice := email.NewService(email.NewRepository(api.db.AppPool), nil)\n" +
				"\t\thandler, _, _ := newTestRouterWithLogger(t.Context(), pool, pool, logger)\n" +
				"\t\tapi.handler.ServeHTTP(recorder, request)\n\t\ts.serve(t, \"a\", guest, request)\n" +
				"\t\tlistener, _ := net.Listen(\"tcp\", \"127.0.0.1:0\")\n\t\tfixture := emailSMTPServer(t, false)\n" +
				"\t\tuse(service, handler, listener, fixture)\n\t})\n}\n",
			want: []string{
				"e2e-bubble", "e2e-bubble", "e2e-bubble", "e2e-bubble", "e2e-bubble", "e2e-bubble", "e2e-bubble",
			},
		},
		{
			name: "a bubble serving a router another helper built",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tsynctest.Test(t, func(t *testing.T) {\n" +
				"\t\thandler := timingHandler(t, jwks)\n\t\ts.serveWith(t, handler, \"a\", guest, request)\n" +
				"\t\thandler.ServeHTTP(recorder, request)\n\t})\n}\n",
			want: []string{"e2e-bubble", "e2e-bubble"},
		},
		{
			name: "a bubble that opens its own pools and router",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tfixture := emailSMTPServer(t, false)\n" +
				"\tsynctest.Test(t, func(t *testing.T) {\n" +
				"\t\towner := bubbleOwnerPool(t)\n\t\tpool := bubbleAppPool(t, tracer)\n" +
				"\t\thandler := newBubbleRouter(t, delay, jwks)\n\t\ts.serveWith(t, handler, \"a\", guest, request)\n" +
				"\t\tnewBubbleRouter(t, nil, jwks).ServeHTTP(recorder, request)\n" +
				"\t\tuse(owner, pool, fixture)\n\t})\n}\n\n" +
				"func bubbleOwnerPool(t *testing.T) fixtureSQL {\n" +
				"\treturn openBubblePool(t, api.db.Pool.Config(), nil)\n}\n\n" +
				"func openBubblePool(t *testing.T, config *pgxpool.Config, tracer pgx.QueryTracer) *pgxpool.Pool {\n" +
				"\tpool, _ := pgxpool.NewWithConfig(t.Context(), config)\n\treturn pool\n}\n\n" +
				"func newBubbleRouter(t *testing.T, delay any, jwks []byte) http.Handler {\n" +
				"\thandler, _, _ := newTestRouterWithLogger(t.Context(), pool, pool, logger)\n\treturn handler\n}\n",
		},
		{
			name: "a bubble that captures pools from outside or hides its callback",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tpool := api.db.AppPool\n\towner := bubbleOwnerPool(t)\n" +
				"\tsynctest.Test(t, func(t *testing.T) {\n\t\t_ = pool.QueryRow(t.Context(), `select 1`)\n" +
				"\t\tuse(owner)\n\t})\n\tsynctest.Test(t, bubble)\n}\n\n" +
				"func run(t *testing.T, pool *pgxpool.Pool) {\n" +
				"\tsynctest.Test(t, func(t *testing.T) {\n\t\tuse(pool)\n\t})\n}\n",
			want: []string{"e2e-bubble", "e2e-bubble", "e2e-bubble", "e2e-bubble"},
		},
		{
			name: "a bubble serving a handler newBubbleRouter did not build",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tsynctest.Test(t, func(t *testing.T) {\n" +
				"\t\tbubble := newBubbleRouter(t, nil, jwks)\n\t\tother := timingHandler(t, jwks)\n" +
				"\t\ts.serveWith(t, other, \"a\", guest, request)\n\t\tuse(bubble)\n\t})\n}\n",
			want: []string{"e2e-bubble"},
		},
		{
			name: "the raw bubble pool constructor and a repository test bubble",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tsynctest.Test(t, func(t *testing.T) {\n" +
				"\t\tdeps := workerDependencies(t, openBubblePool(t, api.db.Pool.Config(), nil))\n" +
				"\t\tuse(deps)\n\t})\n}\n",
			want: []string{"e2e-bubble", "e2e-owner-pool"},
		},
		{
			name: "a raw bubble pool constructor value and shared Valkey clients in a bubble",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\topen := openBubblePool\n" +
				"\tclient := leaderboardValkey.client\n\tsynctest.Test(t, func(t *testing.T) {\n" +
				"\t\tuse(open, client, leaderboardValkey.client)\n\t})\n}\n",
			want: []string{"e2e-bubble", "e2e-bubble", "e2e-bubble"},
		},
		{
			name: "an owner-role router built from the owner pool's configuration",
			path: path,
			source: header + "func TestX(t *testing.T) {\n" +
				"\tpool, _ := pgxpool.NewWithConfig(t.Context(), api.db.Pool.Config())\n" +
				"\thandler, _, _ := newTestRouterWithLogger(t.Context(), pool, pool, logger)\n\tuse(handler)\n}\n",
			want: []string{"e2e-owner-pool"},
		},
		{
			name: "a reset method value",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tserialtest.Require(t, \"x\")\n" +
				"\treset := api.db.Reset\n\t_ = reset(t.Context())\n}\n",
			want: []string{"e2e-reset"},
		},
		{
			name: "a baseline case seeded from Go",
			path: path,
			source: header + "func TestX(t *testing.T) {\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `insert into languages (code) values ('x')`)\n" +
				"\trunBaselineCase(t, name, 200, impl, productionAdmin)\n}\n",
			want: []string{"e2e-case-seed"},
		},
		{
			name: "the suite database escaping its fields",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tfixture := api.db\n\t_ = fixture.Reset(t.Context())\n" +
				"\tother, _ := testpostgres.New(t.Context())\n\tuse(other)\n}\n",
			want: []string{"e2e-db", "e2e-db"},
		},
		{
			name: "the suite database through its fields",
			path: path,
			source: header + "func newTestAPI(ctx context.Context) (*suite, error) {\n" +
				"\tdb, _ := testpostgres.New(ctx)\n\treturn &suite{db: db}, nil\n}\n\n" +
				"func TestX(t *testing.T) {\n\tunavailable := &suite{db: api.db, handler: handler}\n" +
				"\t_ = api.db.SeedTenant(t.Context(), key)\n\tuse(unavailable, api.db.AppPool)\n}\n",
		},
		{
			name: "the owner role through fixtureSQL's pool or the DSN",
			path: path,
			source: header + "func (f fixtureSQL) Exec(ctx context.Context, sql string) {\n" +
				"\t_, _ = f.pool.Exec(ctx, sql)\n}\n\n" +
				"func TestX(t *testing.T) {\n\towner := bubbleOwnerPool(t)\n" +
				"\tdeps := workerDependencies(t, owner.pool)\n" +
				"\tpool, _ := pgxpool.New(t.Context(), api.db.DSN)\n\tuse(deps, pool)\n}\n",
			want: []string{"e2e-owner-pool", "e2e-owner-pool"},
		},
		{
			name: "a Valkey client opened before the bubble, and a fixtureSQL pool getter",
			path: path,
			source: header + "func (f fixtureSQL) Raw() *pgxpool.Pool {\n\treturn f.pool\n}\n\n" +
				"func TestX(t *testing.T) {\n\tclient, _ := valkeygo.NewClient(option)\n" +
				"\tsynctest.Test(t, func(t *testing.T) {\n\t\tuse(client)\n\t})\n}\n",
			want: []string{"e2e-owner-pool", "e2e-bubble"},
		},
		{
			name: "Valkey clients declared or opened through infra before the bubble",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tvar client valkeygo.Client\n" +
				"\tclient, _ = valkeygo.NewClient(option)\n" +
				"\topened, _ := valkeyinfra.Open(t.Context(), url, timeout)\n" +
				"\tsynctest.Test(t, func(t *testing.T) {\n\t\tuse(client, opened)\n\t})\n}\n",
			want: []string{"e2e-bubble", "e2e-bubble"},
		},
		{
			name: "a Valkey client variable with an initializer",
			path: path,
			source: header + "func TestX(t *testing.T) {\n" +
				"\tvar client valkeygo.Client = newLeaderboardTestClient(t)\n" +
				"\tsynctest.Test(t, func(t *testing.T) {\n\t\tuse(client)\n\t})\n}\n",
			want: []string{"e2e-bubble"},
		},
		{
			name: "a suite Valkey client handed to a bubble as a parameter",
			path: path,
			source: header + "func run(t *testing.T, client valkeygo.Client) {\n" +
				"\tsynctest.Test(t, func(t *testing.T) {\n\t\tuse(client)\n\t})\n}\n",
			want: []string{"e2e-bubble"},
		},
		{
			name: "PostgreSQL resets outside resetDatabase",
			path: path,
			source: header + "func TestX(t *testing.T) {\n" + "\tserialtest.Require(t, \"x\")\n" +
				"\t_ = api.db.Reset(t.Context(), \"testdata/x/setup.sql\")\n}\n",
			want: []string{"e2e-reset"},
		},
		{
			name: "resetDatabase resets PostgreSQL and the relationships",
			path: path,
			source: header + "func resetDatabase(t testing.TB, seeds []string, relationships ...string) {\n" +
				"\tserialtest.Require(t, \"x\")\n\t_ = api.db.Reset(t.Context(), seeds...)\n}\n\n" +
				"func TestX(t *testing.T) {\n\tresetDatabase(t, nil)\n}\n",
		},
		{
			name: "jwt.TimeFunc written by a test",
			path: path,
			source: header + "func TestX(t *testing.T) {\n\tserialtest.Require(t, \"x\")\n" +
				"\tprevious := jwt.TimeFunc\n\tjwt.TimeFunc = time.Now\n" +
				"\tt.Cleanup(func() { jwt.TimeFunc = previous })\n}\n",
			want: []string{"e2e-jwt-time", "e2e-jwt-time"},
		},
		{
			name: "jwt.TimeFunc in the suite and withJWTTime",
			path: path,
			source: header +
				"func runTests(m *testing.M) int {\n\tjwt.TimeFunc = fixtureTime\n\treturn m.Run()\n}\n\n" +
				"func withJWTTime(t testing.TB, now func() time.Time) {\n\tserialtest.Require(t, \"x\")\n" +
				"\tjwt.TimeFunc = now\n\tt.Cleanup(func() { jwt.TimeFunc = fixtureTime })\n}\n\n" +
				"func TestX(t *testing.T) {\n\twithJWTTime(t, time.Now)\n}\n",
		},
		{
			name: "golden cases seeded from Go",
			path: path,
			source: header + "func TestX(t *testing.T) {\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `insert into languages (code) values ('x')`)\n" +
				"\tt.Run(\"case\", func(t *testing.T) {\n\t\tbatch.Queue(\"update logs set x = 1\")\n" +
				"\t\trunScenarioCase(t, name, 200, impl)\n\t})\n}\n",
			want: []string{"e2e-case-seed", "e2e-case-seed"},
		},
		{
			name: "golden cases that only read, and Go seeds in tests without cases",
			path: path,
			source: header + "func TestX(t *testing.T) {\n" +
				"\t_ = api.db.Pool.QueryRow(t.Context(), `select count(*) from logs`).Scan(&n)\n" +
				"\trunCase(t, api, name, 200, impl)\n}\n\n" +
				"func TestY(t *testing.T) {\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `insert into tenants (key) values ($1)`, key)\n}\n",
		},
	})
}
