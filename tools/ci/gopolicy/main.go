package main

import (
	"bytes"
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
	for _, dir := range []string{"services", "tools"} {
		err := filepath.WalkDir(filepath.Join(root, dir), func(name string, entry fs.DirEntry, walkErr error) error {
			if walkErr != nil {
				return walkErr
			}
			if entry.IsDir() {
				if entry.Name() == "generated" {
					return filepath.SkipDir
				}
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
			if ast.IsGenerated(file) {
				return nil
			}
			files++
			rel, err := filepath.Rel(root, name)
			if err != nil {
				return err
			}
			rel = filepath.ToSlash(rel)
			if !formatted(source) {
				violations++
				fmt.Fprintf(out, "%s: gofmt: run gofmt -w %s\n", rel, rel)
			}
			if !strings.HasPrefix(rel, "services/tadoku-api/") {
				return nil
			}
			for _, f := range analyzeCalls(rel, file) {
				violations++
				fmt.Fprintf(out, "%s:%d: %s: %s\n", rel, fset.Position(f.pos).Line, f.rule, f.message)
			}
			return nil
		})
		if err != nil {
			return err
		}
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
