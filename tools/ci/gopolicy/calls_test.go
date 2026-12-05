package main

import (
	"go/parser"
	"go/token"
	"slices"
	"testing"
)

func TestAnalyzeCalls(t *testing.T) {
	for _, test := range []struct {
		name   string
		path   string
		source string
		want   []string
	}{
		{
			name:   "uuid in application code",
			path:   "services/tadoku-api/features/logs/service.go",
			source: "package logs\n\nimport \"github.com/google/uuid\"\n\nvar a, b = uuid.New(), uuid.NewString()\n",
			want:   []string{"uuid-outside-uuidx", "uuid-outside-uuidx"},
		},
		{
			name:   "aliased uuid import",
			path:   "services/tadoku-api/app/api/x.go",
			source: "package api\n\nimport guuid \"github.com/google/uuid\"\n\nvar a, _ = guuid.NewV7()\n",
			want:   []string{"uuid-outside-uuidx"},
		},
		{
			name:   "uuid from a reader",
			path:   "services/tadoku-api/app/api/x.go",
			source: "package api\n\nimport \"github.com/google/uuid\"\n\nvar a, _ = uuid.NewRandomFromReader(nil)\n",
			want:   []string{"uuid-outside-uuidx"},
		},
		{
			name: "parsing a uuid",
			path: "services/tadoku-api/app/api/x.go",
			source: "package api\n\nimport \"github.com/google/uuid\"\n\n" +
				"var a = uuid.MustParse(\"00000000-0000-0000-0000-000000000000\")\n",
		},
		{
			name:   "uuidx owns generation",
			path:   "services/tadoku-api/internal/uuidx/uuidx.go",
			source: "package uuidx\n\nimport \"github.com/google/uuid\"\n\nvar a = uuid.New()\n",
		},
		{
			name:   "tests may generate fixture ids",
			path:   "services/tadoku-api/features/logs/service_test.go",
			source: "package logs\n\nimport \"github.com/google/uuid\"\n\nvar a = uuid.New()\n",
		},
		{
			name:   "test support packages may generate fixture ids",
			path:   "services/tadoku-api/internal/testpostgres/database.go",
			source: "package testpostgres\n\nimport \"github.com/google/uuid\"\n\nvar a = uuid.NewString()\n",
		},
		{
			name:   "unrelated package named New",
			path:   "services/tadoku-api/features/logs/service.go",
			source: "package logs\n\nimport \"errors\"\n\nvar a = errors.New(\"x\")\n",
		},
		{
			name: "skipped test",
			path: "services/tadoku-api/features/logs/service_test.go",
			source: "package logs\n\nimport \"testing\"\n\n" +
				"func TestX(t *testing.T) {\n\tt.Skip(\"no db\")\n\tt.Skipf(\"%s\", \"x\")\n" +
				"\tt.SkipNow()\n}\n",
			want: []string{"test-skip", "test-skip", "test-skip"},
		},
		{
			name: "skip method outside tests",
			path: "services/tadoku-api/features/logs/reader.go",
			source: "package logs\n\ntype reader struct{}\n\n" +
				"func (reader) Skip() {}\n\nfunc use(r reader) { r.Skip() }\n",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			file, err := parser.ParseFile(token.NewFileSet(), test.path, test.source, 0)
			if err != nil {
				t.Fatal(err)
			}

			var got []string
			for _, f := range analyzeCalls(test.path, file) {
				got = append(got, f.rule)
			}

			if !slices.Equal(got, test.want) {
				t.Errorf("rules = %q, want %q", got, test.want)
			}
		})
	}
}
