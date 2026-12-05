package main

import (
	"go/parser"
	"go/token"
	"slices"
	"testing"
)

func TestAnalyzeE2E(t *testing.T) {
	const e2e = "services/tadoku-api/e2e/"
	for _, test := range []struct {
		name   string
		path   string
		source string
		want   []string
	}{
		{
			name: "test discovers cases from a directory",
			path: e2e + "contest_list_test.go",
			source: "package e2e_test\n\nimport \"os\"\n\n" +
				"func TestCases() {\n\tentries, _ := os.ReadDir(\"testdata/ListContests\")\n\t_ = entries\n}\n",
			want: []string{"e2e-case-discovery"},
		},
		{
			name: "glob and walk",
			path: e2e + "x_test.go",
			source: "package e2e_test\n\nimport (\n\t\"io/fs\"\n\t\"path/filepath\"\n)\n\n" +
				"func cases() {\n\tfilepath.Glob(\"testdata/*\")\n\tfilepath.WalkDir(\"testdata\", nil)\n" +
				"\tfilepath.Walk(\"testdata\", nil)\n\tfs.WalkDir(nil, \".\", nil)\n}\n",
			want: []string{"e2e-case-discovery", "e2e-case-discovery", "e2e-case-discovery", "e2e-case-discovery"},
		},
		{
			name: "harness validates a case directory",
			path: e2e + "api_test.go",
			source: "package e2e_test\n\nimport \"os\"\n\n" +
				"func checkKnownCaseFiles(caseDir string) error {\n\t_, err := os.ReadDir(caseDir)\n\treturn err\n}\n",
		},
		{
			name: "harness name in another file",
			path: e2e + "contest_list_test.go",
			source: "package e2e_test\n\nimport \"os\"\n\n" +
				"func checkKnownCaseFiles(caseDir string) error {\n\t_, err := os.ReadDir(caseDir)\n\treturn err\n}\n",
			want: []string{"e2e-case-discovery"},
		},
		{
			name: "aliased os import",
			path: e2e + "contest_list_test.go",
			source: "package e2e_test\n\nimport sys \"os\"\n\n" +
				"func cases() {\n\tsys.ReadDir(\"testdata\")\n}\n",
			want: []string{"e2e-case-discovery"},
		},
		{
			name: "listing through an open directory or ioutil",
			path: e2e + "contest_list_test.go",
			source: "package e2e_test\n\nimport (\n\t\"io/ioutil\"\n\t\"os\"\n)\n\n" +
				"func cases() {\n\tf, _ := os.Open(\"testdata\")\n\tf.Readdirnames(-1)\n\tf.Readdir(-1)\n" +
				"\tf.ReadDir(-1)\n\tioutil.ReadDir(\"testdata\")\n}\n",
			want: []string{"e2e-case-discovery", "e2e-case-discovery", "e2e-case-discovery", "e2e-case-discovery"},
		},
		{
			name: "walkFixtures outside the fixture lint",
			path: e2e + "contest_list_test.go",
			source: "package e2e_test\n\n" +
				"func cases() {\n\twalkFixtures(\"testdata/ListContests\", nil)\n}\n",
			want: []string{"e2e-case-discovery"},
		},
		{
			name: "walkFixtures in the fixture lint",
			path: e2e + "fixture_lint_requests_test.go",
			source: "package e2e_test\n\n" +
				"func lint() {\n\twalkFixtures(\"testdata\", nil)\n}\n",
		},
		{
			name: "local variable named filepath",
			path: e2e + "contest_list_test.go",
			source: "package e2e_test\n\nimport \"path/filepath\"\n\ntype paths struct{}\n\n" +
				"func (paths) Glob(string) {}\n\nvar _ = filepath.Join\n\n" +
				"func cases() {\n\tvar filepath paths\n\tfilepath.Glob(\"x\")\n}\n",
		},
		{
			name:   "directory reads outside e2e",
			path:   "services/tadoku-api/features/logs/service_test.go",
			source: "package logs\n\nimport \"os\"\n\nvar entries, _ = os.ReadDir(\"testdata\")\n",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			file, err := parser.ParseFile(token.NewFileSet(), test.path, test.source, 0)
			if err != nil {
				t.Fatal(err)
			}
			var got []string
			for _, f := range analyzeE2E(test.path, file) {
				got = append(got, f.rule)
			}
			if !slices.Equal(got, test.want) {
				t.Errorf("rules = %q, want %q", got, test.want)
			}
		})
	}
}
