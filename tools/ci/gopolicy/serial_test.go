package main

import "testing"

func TestAnalyzeSerialMutations(t *testing.T) {
	const header = "package e2e\n\nimport (\n\t\"testing\"\n\n\t\"github.com/golang-jwt/jwt/v4\"\n" +
		"\t\"github.com/google/uuid\"\n\t\"github.com/tadoku/tadoku/services/tadoku-api/app/worker\"\n" +
		"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest\"\n" +
		"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/timex\"\n)\n\n"
	const guard = "\tserialtest.Require(t, \"x\")\n"
	runRuleCases(t, []ruleCase{
		{
			name: "process-wide mutations without the guard",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n" +
				"\tjwt.TimeFunc = nil\n\tuuid.SetRand(nil)\n" +
				"\t_ = api.db.Reset(t.Context())\n\tflipt.Reset()\n\tapi.flipt.SetUnavailable(true)\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `alter table jobs add constraint x check (false)`)\n" +
				"\tt.Cleanup(func() { _, _ = api.db.Pool.Exec(t.Context(), \"drop trigger x on \"+table) })\n" +
				"\t_, _ = worker.NewApplication(deps, config)\n}\n",
			want: []string{
				"serial-mutation", "serial-mutation", "serial-mutation", "serial-mutation",
				"serial-mutation", "serial-mutation", "serial-mutation", "serial-mutation",
				"e2e-jwt-time", "e2e-reset",
			},
		},
		{
			name: "process-wide mutations behind the guard",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n" + guard +
				"\tjwt.TimeFunc = nil\n\tuuid.SetRand(nil)\n\t_ = api.db.Reset(t.Context())\n" +
				"\tt.Cleanup(func() { api.flipt.SetUnavailable(false) })\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `create trigger x before insert on jobs`)\n" +
				"\t_, _ = worker.NewApplication(deps, config)\n}\n",
			want: []string{"e2e-jwt-time", "e2e-reset"},
		},
		{
			name: "grants, truncation and disabled triggers without the guard",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `grant select on jobs to reader`)\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `truncate languages`)\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `alter table jobs disable trigger x`)\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `create unique index x on jobs (id)`)\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `create temporary table x (id int)`)\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `create materialized view x as select 1`)\n}\n",
			want: []string{
				"serial-mutation", "serial-mutation", "serial-mutation", "serial-mutation", "serial-mutation",
				"serial-mutation",
			},
		},
		{
			name: "tenant-scoped writes, scenario workers and suite setup",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `insert into languages (code) values ('x')`)\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `update logs set note = 'grant access' where id = 1`)\n}\n\n" +
				"func (s *scenario) startWorker(t testing.TB) {\n\t_, _ = worker.NewApplication(deps, config)\n}\n\n" +
				"func runTests(m *testing.M) int {\n\tjwt.TimeFunc = nil\n\treturn m.Run()\n}\n",
		},
		{
			name: "a guard in a sibling subtest or after the mutation",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n" +
				"\tt.Run(\"serial\", func(t *testing.T) {\n\t" + guard + "\t})\n" +
				"\tt.Run(\"parallel\", func(t *testing.T) {\n\t\tt.Parallel()\n\t\tuuid.SetRand(nil)\n\t})\n" +
				"\tjwt.TimeFunc = nil\n" + guard + "}\n",
			want: []string{"serial-mutation", "serial-mutation", "e2e-jwt-time"},
		},
		{
			name: "a parent's guard, a conditional guard and a deferred guard",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n" + guard +
				"\tt.Run(\"sub\", func(t *testing.T) {\n\t\tt.Parallel()\n\t\tuuid.SetRand(nil)\n\t})\n}\n\n" +
				"func TestY(t *testing.T) {\n\tif ok {\n\t" + guard + "\t}\n\tuuid.SetRand(nil)\n}\n\n" +
				"func TestZ(t *testing.T) {\n\tdefer serialtest.Require(t, \"x\")\n\tuuid.SetRand(nil)\n}\n",
			want: []string{"serial-mutation", "serial-mutation", "serial-mutation"},
		},
		{
			name: "a subtest guarding its parent's T",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(parent *testing.T) {\n" +
				"\tparent.Run(\"sub\", func(child *testing.T) {\n\t\tchild.Parallel()\n" +
				"\t\tserialtest.Require(parent, \"x\")\n\t\tuuid.SetRand(nil)\n\t})\n}\n",
			want: []string{"serial-mutation"},
		},
		{
			name: "a guarded parent's callback taking an unnamed test",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n" + guard +
				"\trunParallel(t, func(*testing.T) {\n\t\tuuid.SetRand(nil)\n\t})\n}\n",
			want: []string{"serial-mutation"},
		},
		{
			name: "a subtest's own guard, and cleanups and helpers of a guarded test",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n" +
				"\tt.Run(\"sub\", func(t *testing.T) {\n\t" + guard + "\t\tuuid.SetRand(nil)\n\t})\n}\n\n" +
				"func TestY(t *testing.T) {\n" + guard +
				"\tt.Cleanup(func() { api.flipt.SetUnavailable(false) })\n" +
				"\tfor range 2 {\n\t\tuuid.SetRand(nil)\n\t}\n}\n",
		},
		{
			name: "scenario methods may start workers but not move the world",
			path: api + "e2e/x_test.go",
			source: header + "func (s *scenario) startWorker(t testing.TB) {\n" +
				"\t_, _ = worker.NewApplication(deps, config)\n}\n\n" +
				"func (s *scenario) at(t testing.TB) {\n" +
				"\ttimex.TheWorld(t, instant, func() {})\n\tuuid.SetRand(nil)\n}\n",
			want: []string{"e2e-the-world", "serial-mutation"},
		},
		{
			name: "e2e TheWorld outside the wrapper",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n\ttimex.TheWorld(t, instant, func() {})\n}\n\n" +
				"func theWorld(t testing.TB, instant time.Time, fn func()) {\n\ttimex.TheWorld(t, instant, fn)\n}\n",
			want: []string{"e2e-the-world"},
		},
		{
			name: "real Flipt SDK clients without the guard",
			path: api + "infra/flipt/x_test.go",
			source: "package flipt\n\nimport (\n\t\"testing\"\n\n\tfliptsdk \"go.flipt.io/flipt-client\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\t_, _ = New(t.Context(), cfg, nil)\n" +
				"\t_, _ = NewProvider(t.Context(), cfg, targets, nil)\n" +
				"\t_, _ = newClient(t.Context(), cfg, nil,\n" +
				"\t\tfunc(ctx context.Context, options ...fliptsdk.Option) (sdkClient, error) {\n" +
				"\t\treturn fliptsdk.NewClient(ctx, options...)\n\t})\n}\n",
			want: []string{"serial-mutation", "serial-mutation", "serial-mutation"},
		},
		{
			name: "real Flipt SDK clients behind the guard, and fakes",
			path: api + "infra/flipt/x_test.go",
			source: "package flipt\n\nimport (\n\t\"testing\"\n\n\tfliptsdk \"go.flipt.io/flipt-client\"\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\tserialtest.Require(t, \"a real Flipt SDK client\")\n" +
				"\t_, _ = New(t.Context(), cfg, nil)\n\t_, _ = fliptsdk.NewClient(t.Context())\n}\n\n" +
				"func TestY(t *testing.T) {\n\tt.Parallel()\n\t_, _ = newClient(t.Context(), cfg, nil, fakeFactory)\n" +
				"\t_, _ = NewTargets(\"local\", \"default\", \"test\")\n}\n",
		},
		{
			name: "Flipt constructors used as factories",
			path: api + "e2e/x_test.go",
			source: "package e2e_test\n\nimport (\n\t\"testing\"\n\n\tfliptsdk \"go.flipt.io/flipt-client\"\n" +
				"\tfliptclient \"github.com/tadoku/tadoku/services/tadoku-api/infra/flipt\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\tt.Parallel()\n\topen := fliptclient.NewProvider\n" +
				"\tbuild(fliptsdk.NewClient)\n\t_, _ = open(t.Context(), cfg, targets, nil)\n}\n",
			want: []string{"serial-mutation", "serial-mutation", "serial-mutation"},
		},
		{
			name: "a Flipt constructor held in a package-level variable",
			path: api + "infra/flipt/x_test.go",
			source: "package flipt\n\nimport \"testing\"\n\nvar createRealClient = New\n\n" +
				"func TestX(t *testing.T) {\n\tt.Parallel()\n\t_, _ = createRealClient(t.Context(), cfg, nil)\n}\n",
			want: []string{"serial-mutation", "serial-mutation", "serial-mutation"},
		},
		{
			name: "a Flipt constructor alias for other files",
			path: api + "infra/flipt/fixtures_test.go",
			source: "package flipt\n\nimport fliptsdk \"go.flipt.io/flipt-client\"\n\n" +
				"var openClient = fliptsdk.NewClient\n",
			want: []string{"serial-mutation"},
		},
		{
			name: "Flipt constructors referenced in tables, returns, closures and maps",
			path: api + "infra/flipt/x_test.go",
			source: "package flipt\n\nimport \"testing\"\n\n" +
				"var openReal = func(ctx context.Context) { _, _ = New(ctx, cfg, nil) }\n\n" +
				"func realFactory() clientFactory {\n\treturn New\n}\n\n" +
				"func TestX(t *testing.T) {\n\tfor _, test := range []struct{ factory any }{{factory: New}} {\n" +
				"\t\tt.Run(\"x\", func(t *testing.T) {\n\t\t\tt.Parallel()\n\t\t\tuse(test.factory)\n\t\t})\n\t}\n" +
				"\tuse(map[string]any{\"real\": NewProvider}, client.New)\n}\n",
			want: []string{
				"serial-mutation", "serial-mutation", "serial-mutation", "serial-mutation", "serial-mutation",
			},
		},
		{
			name: "parallel subtests under a guarded parent holding a Flipt constructor",
			path: api + "infra/flipt/x_test.go",
			source: "package flipt\n\nimport (\n\t\"testing\"\n\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\tserialtest.Require(t, \"a real Flipt SDK client\")\n" +
				"\topen := New\n" +
				"\tt.Run(\"a\", func(t *testing.T) {\n\t\tt.Parallel()\n" +
				"\t\t_, _ = open(t.Context(), cfg, nil)\n\t})\n}\n",
			want: []string{"serial-mutation"},
		},
		{
			name: "parallel subtests under a guarded parent enabling Flipt",
			path: api + "cmd/tadoku-api/main_test.go",
			source: "package main\n\nimport (\n\t\"testing\"\n\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\tserialtest.Require(t, \"a real Flipt SDK client\")\n" +
				"\tcfg := validConfig(t)\n\tcfg.FliptEnabled = true\n\tother := config{FliptEnabled: true}\n" +
				"\tt.Run(\"a\", func(t *testing.T) {\n\t\tt.Parallel()\n\t\tstart(cfg, other)\n\t})\n}\n",
			want: []string{"serial-mutation"},
		},
		{
			name: "production helpers that open a real SDK engine",
			path: api + "infra/flipt/x_test.go",
			source: "package flipt\n\nimport \"testing\"\n\n" +
				"func TestX(t *testing.T) {\n\tt.Parallel()\n\ttransport := &observedTransport{state: state}\n" +
				"\t_ = loadSnapshot(t.Context(), \"default\", payload)\n\tuse(transport)\n}\n",
			want: []string{"serial-mutation", "serial-mutation", "serial-mutation"},
		},
		{
			name: "a configuration that enables Flipt",
			path: api + "cmd/tadoku-api/main_test.go",
			source: "package main\n\nimport \"testing\"\n\n" +
				"func TestX(t *testing.T) {\n\tcfg := validConfig(t)\n\tcfg.FliptEnabled = true\n" +
				"\tother := config{FliptEnabled: true}\n\tcfg.FliptEnabled = false\n\tcfg.FliptEnabled = enabled\n" +
				"\tuse(other)\n}\n",
			want: []string{"serial-mutation", "serial-mutation", "serial-mutation"},
		},
		{
			name: "a real Flipt provider in another package",
			path: api + "e2e/x_test.go",
			source: "package e2e_test\n\nimport (\n\t\"testing\"\n\n" +
				"\tfliptclient \"github.com/tadoku/tadoku/services/tadoku-api/infra/flipt\"\n)\n\n" +
				"func TestX(t *testing.T) {\n\t_, _ = fliptclient.NewProvider(t.Context(), cfg, targets, nil)\n" +
				"\t_, _ = fliptclient.NewTargets(\"local\", \"default\", \"test\")\n}\n",
			want: []string{"serial-mutation"},
		},
		{
			name: "clock and UUID writes outside e2e",
			path: api + "transport/http/x_test.go",
			source: header + "func TestX(t *testing.T) {\n\tjwt.TimeFunc = nil\n\tuuid.SetRand(nil)\n" +
				"\t_ = db.Reset(t.Context())\n}\n",
			want: []string{"serial-mutation", "serial-mutation"},
		},
	})
}
