package main

import (
	"go/parser"
	"go/token"
	"slices"
	"testing"
)

func TestAnalyze(t *testing.T) {
	source := `// Package sample merely repeats its name.
package sample

//go:generate echo keep

// Use starts a task. Call Close after it finishes.
func Use() { _ = "// not a comment" }

//nolint:example
func Suppressed() {}

func test() {
	// A narration comment.

	// Test safety: only use disposable state.
	println("ready") // An inline comment.
}
`
	file, err := parser.ParseFile(token.NewFileSet(), "sample.go", source, parser.ParseComments)
	if err != nil {
		t.Fatal(err)
	}
	if got := len(analyze(file, true)); got != 4 {
		t.Fatalf("test code violations=%d, want 4", got)
	}
	if got := len(analyze(file, false)); got != 5 {
		t.Fatalf("application code violations=%d, want 5", got)
	}
}

func TestUndocumentedJobs(t *testing.T) {
	source := `package jobs

// SendEmailV1 sends one stored email. Replay skips a sent email; there is no cancel path.
type SendEmailV1 struct{}

// DeleteAccountV1 deletes a user's data.
type DeleteAccountV1 struct{}

type RenameV1 struct{}

type Type string
`
	file, err := parser.ParseFile(token.NewFileSet(), "jobs.go", source, parser.ParseComments)
	if err != nil {
		t.Fatal(err)
	}
	var got []string
	for _, spec := range undocumentedJobs(file) {
		got = append(got, spec.Name.Name)
	}
	if want := []string{"DeleteAccountV1", "RenameV1"}; !slices.Equal(got, want) {
		t.Errorf("undocumentedJobs() = %q, want %q", got, want)
	}
}
