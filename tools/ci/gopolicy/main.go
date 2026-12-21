package main

import (
	"bytes"
	"errors"
	"fmt"
	"go/ast"
	"go/format"
	"go/parser"
	"go/token"
	"io"
	"io/fs"
	"os"
	"path/filepath"
	"strings"
)

type finding struct {
	pos     token.Pos
	rule    string
	message string
}

func main() {
	if err := check(os.Getenv("BUILD_WORKSPACE_DIRECTORY"), os.Stdout); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}

func check(root string, out io.Writer) error {
	if root == "" {
		return fmt.Errorf("run with bazel run //tools/ci/gopolicy")
	}
	var files, violations int
	report := func(location, rule, message string) {
		violations++
		fmt.Fprintf(out, "%s: %s: %s\n", location, rule, message)
	}
	packages := newIndex()
	interfaces := newInterfaceIndex()
	allowed, err := readTestLayoutAllowlist(root)
	if err != nil {
		return err
	}
	for _, dir := range []string{"services", "tools"} {
		err := filepath.WalkDir(filepath.Join(root, dir), func(name string, entry fs.DirEntry, walkErr error) error {
			if errors.Is(walkErr, fs.ErrNotExist) && name == filepath.Join(root, dir) {
				return nil
			}
			if walkErr != nil {
				return walkErr
			}
			if entry.IsDir() {
				return nil
			}
			if !strings.HasSuffix(name, ".go") {
				return nil
			}
			source, err := os.ReadFile(name)
			if err != nil {
				return err
			}
			fset := token.NewFileSet()
			file, err := parser.ParseFile(fset, name, source, parser.ParseComments)
			if err != nil {
				return err
			}
			rel, err := filepath.Rel(root, name)
			if err != nil {
				return err
			}
			rel = filepath.ToSlash(rel)
			if ast.IsGenerated(file) {
				for _, f := range analyzeGenerated(rel, file) {
					report(fmt.Sprintf("%s:%d", rel, fset.Position(f.pos).Line), f.rule, f.message)
				}
				return nil
			}
			files++
			packages.add(rel, fset, file)
			interfaces.add(rel, fset, file)
			if !formatted(source) {
				violations++
				fmt.Fprintf(out, "%s: gofmt: run gofmt -w %s\n", rel, rel)
			}
			findings := analyzeRules(rel, file)
			if strings.HasPrefix(rel, "services/tadoku-api/") {
				findings = append(analyzeCalls(rel, file), findings...)
			}
			findings = append(findings, analyzeAuthz(rel, file)...)
			findings = append(findings, analyzeE2E(rel, file)...)
			if message := testLayout(rel, file); message != "" {
				if _, ok := allowed[rel]; ok {
					delete(allowed, rel)
				} else {
					findings = append(findings, finding{pos: file.Name.Pos(), rule: "test-layout", message: message})
				}
			}
			for _, f := range append(findings, analyzeRepo(rel, file)...) {
				report(fmt.Sprintf("%s:%d", rel, fset.Position(f.pos).Line), f.rule, f.message)
			}
			return nil
		})
		if err != nil {
			return err
		}
	}
	for _, stale := range sortedKeys(allowed) {
		report(fmt.Sprintf("%s:%d", testLayoutAllowlist, allowed[stale]), "test-layout",
			stale+" is no longer a white-box test; delete its line, the allowlist only shrinks")
	}
	packages.report(report)
	interfaces.report(report)
	if err := checkModule(root, report); err != nil {
		return err
	}
	fmt.Fprintf(out, "Gopolicy checked %d handwritten Go files; %d violations\n", files, violations)
	if violations != 0 {
		return fmt.Errorf("Go source policy failed")
	}
	return nil
}

func formatted(source []byte) bool {
	output, err := format.Source(source)
	return err == nil && bytes.Equal(output, source)
}
