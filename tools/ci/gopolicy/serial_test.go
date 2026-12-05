package main

import "testing"

func TestAnalyzeSerialMutations(t *testing.T) {
	const header = "package e2e\n\nimport (\n\t\"testing\"\n\n\t\"github.com/golang-jwt/jwt/v4\"\n" +
		"\t\"github.com/google/uuid\"\n\t\"github.com/tadoku/tadoku/services/tadoku-api/app/worker\"\n" +
		"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest\"\n)\n\n"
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
		},
		{
			name: "tenant-scoped writes, scenario workers and suite setup",
			path: api + "e2e/x_test.go",
			source: header + "func TestX(t *testing.T) {\n" +
				"\t_, _ = api.db.Pool.Exec(t.Context(), `insert into languages (code) values ('x')`)\n}\n\n" +
				"func (s *scenario) startWorker(t testing.TB) {\n\t_, _ = worker.NewApplication(deps, config)\n}\n\n" +
				"func runTests(m *testing.M) int {\n\tjwt.TimeFunc = nil\n\treturn m.Run()\n}\n",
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
