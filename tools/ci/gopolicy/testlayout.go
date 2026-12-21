package main

import (
	"fmt"
	"go/ast"
	"os"
	"path"
	"path/filepath"
	"regexp"
	"strings"
)

// testLayoutAllowlist lists the test files that broke the test-layout rule when it was adopted. It only shrinks:
// gopolicy fails on a stale entry and tools/ci/check_pr_diff.sh on an added one.
const testLayoutAllowlist = "tools/ci/gopolicy/test-layout-allowlist.txt"

var serviceE2E = regexp.MustCompile(`^services/[^/]+/e2e/`)

// testLayout returns why a test file breaks the test-layout rule, or "". Outside a service's top-level e2e/, tests
// are black-box: package <name>_test, through the exported API.
func testLayout(rel string, file *ast.File) string {
	name := file.Name.Name
	switch {
	case !strings.HasSuffix(rel, "_test.go") || serviceE2E.MatchString(rel) || strings.HasSuffix(name, "_test"):
		return ""
	case name == "main":
		return "test in package main; run the built binary from the service's e2e/, " +
			"or from package main_test for a tool"
	case strings.HasPrefix(path.Base(rel), "export_"):
		return "export_test.go re-exports internals to tests; test through the exported API"
	}
	return fmt.Sprintf("white-box test in package %s; use package %s_test through the exported API, "+
		"or move the case to the service's e2e/", name, name)
}

// readTestLayoutAllowlist maps each allowlisted path to its line number. A missing file allows nothing.
func readTestLayoutAllowlist(root string) (map[string]int, error) {
	content, err := os.ReadFile(filepath.Join(root, testLayoutAllowlist))
	if os.IsNotExist(err) {
		return map[string]int{}, nil
	}
	if err != nil {
		return nil, err
	}
	lines := map[string]int{}
	for number, line := range strings.Split(string(content), "\n") {
		if line = strings.TrimSpace(line); line != "" && !strings.HasPrefix(line, "#") {
			lines[line] = number + 1
		}
	}
	return lines, nil
}
