package main

import "testing"

func TestAnalyzeTestRules(t *testing.T) {
	runRuleCases(t, []ruleCase{
		{
			name: "test checks",
			path: api + "features/logs/logs_repository_test.go",
			source: "package logs\n\nimport (\n\t\"io\"\n\t\"reflect\"\n\t\"testing\"\n)\n\nvar ErrX error\n\n" +
				"func TestX(t *testing.T) {\n\tvar c io.Closer\n\tdefer c.Close()\n\tvar err error\n" +
				"\tif err == ErrX {\n\t}\n\t_ = reflect.DeepEqual(err, ErrX)\n\tif err != io.EOF {\n\t}\n}\n",
			want: []string{"test-checks", "test-checks", "test-checks", "test-checks"},
		},
		{
			name: "test cleanup and errors.Is",
			path: api + "features/logs/logs_repository_test.go",
			source: "package logs\n\nimport (\n\t\"errors\"\n\t\"io\"\n\t\"testing\"\n)\n\nvar ErrX error\n\n" +
				"func TestX(t *testing.T) {\n\tvar c io.Closer\n\tt.Cleanup(func() { _ = c.Close() })\n" +
				"\tvar err error\n" +
				"\tif errors.Is(err, ErrX) || err == nil {\n\t}\n}\n",
		},
		{
			name: "application test selector",
			path: api + "e2e/api_test.go",
			source: "package e2e\n\nimport (\n\t\"flag\"\n\t\"os\"\n)\n\n" +
				"var only = flag.String(\"only\", \"\", \"\")\nvar shard = os.Getenv(\"TEST_SHARD_INDEX\")\n",
			want: []string{"test-selector", "test-selector"},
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
			source: "package logs\n\nimport (\n\t\"testing\"\n\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres\"\n" +
				"\t\"pgregory.net/rapid\"\n)\n\n" +
				"func TestP(t *testing.T) {\n\trapid.Check(t, func(r *rapid.T) {\n" +
				"\t\t_, _ = testpostgres.New(t.Context())\n\t})\n}\n",
			want: []string{"property-database"},
		},
		{
			name: "one database per property",
			path: api + "features/logs/logs_property_repository_test.go",
			source: "package logs\n\nimport (\n\t\"testing\"\n\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres\"\n" +
				"\t\"pgregory.net/rapid\"\n)\n\n" +
				"func TestP(t *testing.T) {\n\tdb, _ := testpostgres.New(t.Context())\n" +
				"\trapid.Check(t, func(r *rapid.T) {\n\t\t_ = db\n\t})\n}\n",
		},
		{
			name: "suite-wide clock",
			path: api + "e2e/main_test.go",
			source: "package e2e\n\nimport (\n\t\"os\"\n\t\"testing\"\n\t\"time\"\n\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/timex\"\n)\n\n" +
				"func TestMain(m *testing.M) { timex.TheWorld(time.Time{}, func() { os.Exit(m.Run()) }) }\n",
			want: []string{"suite-clock"},
		},
		{
			name: "request clock",
			path: api + "e2e/golden_test.go",
			source: "package e2e\n\nimport (\n\t\"time\"\n\n" +
				"\t\"github.com/tadoku/tadoku/services/tadoku-api/internal/timex\"\n)\n\n" +
				"func theWorld(fn func()) { timex.TheWorld(time.Time{}, fn) }\n",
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
				"func TestX(t *testing.T) {\n\tnewScenario(t)\n\tt.Run(\"a\", func(t *testing.T) {\n" +
				"\t\tt.Parallel()\n\t})\n}\n",
			want: []string{"scenario-parallel"},
		},
		{
			name: "overlapping scenarios",
			path: api + "e2e/logs_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc newScenario(t *testing.T) {}\n" +
				"func meetScenario(t *testing.T) {}\n\n" +
				"func TestX(t *testing.T) {\n\tnewScenario(t)\n\tt.Run(\"a\", func(t *testing.T) {\n" +
				"\t\tt.Parallel()\n\t\tmeetScenario(t)\n\t})\n}\n",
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
				"func TestX(t *testing.T) {\n\tt.Run(\"a\", func(t *testing.T) {\n\t\tt.Parallel()\n" +
				"\t\tnewScenario(t)\n\t})\n" +
				"\tt.Run(\"b\", func(t *testing.T) {\n\t\tt.Parallel()\n\t\tnewScenario(t)\n\t})\n}\n",
		},
		{
			name: "journey outside the journeys file",
			path: api + "e2e/logs_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc runJourney(*testing.T, any) {}\n\n" +
				"func TestX(t *testing.T) { runJourney(t, nil) }\n",
			want: []string{"journey-file"},
		},
		{
			name: "journey in the journeys file",
			path: api + "e2e/logs_journeys_test.go",
			source: "package e2e\n\nimport \"testing\"\n\nfunc runJourney(*testing.T, any) {}\n\n" +
				"func TestX(t *testing.T) { runJourney(t, nil) }\n",
		},
	})
}
