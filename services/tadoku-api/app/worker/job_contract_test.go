package worker

import (
	"bytes"
	"context"
	"encoding/json"
	"go/ast"
	"go/parser"
	"go/token"
	"os"
	"path/filepath"
	"reflect"
	"slices"
	"strconv"
	"strings"
	"testing"
	"time"

	"github.com/bazelbuild/rules_go/go/tools/bazel"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
)

// TestJobContracts pins every job type domain/jobs defines: the worker registers it, and its persisted payload golden
// in domain/jobs/testdata/<type>.json decodes through the registration, validates and encodes back unchanged, so rows
// an older release stored still run. Retire a type by deleting its constant, value and golden together.
func TestJobContracts(t *testing.T) {
	source, err := bazel.Runfile("services/tadoku-api/domain/jobs/jobs.go")
	if err != nil {
		t.Fatal(err)
	}
	dir := filepath.Dir(source)
	defined := definedJobTypes(t, dir)
	if len(defined) == 0 {
		t.Fatal("found no jobs.Type constants")
	}

	application, err := NewApplication(allDependencies, Config{
		Scope:           baseWorkerScope(t),
		Concurrency:     1,
		ShutdownTimeout: time.Second,
	})
	if err != nil {
		t.Fatal(err)
	}
	registered := application.runner.handlers.types()
	for _, typ := range defined {
		if !slices.Contains(registered, typ) {
			t.Errorf("job type %s is not in registrations; register its handler and execution policy", typ)
		}
	}

	goldens, err := filepath.Glob(filepath.Join(dir, "testdata", "*.json"))
	if err != nil {
		t.Fatal(err)
	}
	for _, golden := range goldens {
		if typ := jobs.Type(strings.TrimSuffix(filepath.Base(golden), ".json")); !slices.Contains(defined, typ) {
			t.Errorf("payload golden %s names no job type; delete it with the retired type", filepath.Base(golden))
		}
	}

	var got []jobs.Job
	handlers, err := registrations(
		recordJob[jobs.InvalidateContestLeaderboardV1](&got),
		recordJob[jobs.InvalidateOfficialLeaderboardV1](&got),
		recordJob[jobs.SendEmailV1](&got),
		recordJob[jobs.DeleteAccountV1](&got),
		recordJob[jobs.DeleteAccountV2](&got),
		recordJob[jobs.AnnounceOAuthAppV1](&got),
	)
	if err != nil {
		t.Fatal(err)
	}
	for _, typ := range defined {
		t.Run(string(typ), func(t *testing.T) {
			payload, err := os.ReadFile(filepath.Join(dir, "testdata", string(typ)+".json"))
			if err != nil {
				t.Fatalf("job type %s needs a persisted payload golden: %v", typ, err)
			}
			got = nil
			if err := handlers.dispatch(t.Context(), jobqueue.ClaimedJob{Type: typ, Payload: payload}); err != nil {
				t.Fatalf("golden payload does not run: %v", err)
			}
			if len(got) != 1 || got[0].Type() != typ {
				t.Fatalf("golden payload reached %v, want one %s job", got, typ)
			}
			encoded, err := json.Marshal(got[0])
			if err != nil {
				t.Fatal(err)
			}
			if !reflect.DeepEqual(jsonValue(t, encoded), jsonValue(t, payload)) {
				t.Errorf(
					"payload shape changed: encodes as %s, stored rows hold %s; add a new versioned type",
					encoded,
					payload,
				)
			}
		})
	}
}

// jsonValue decodes raw keeping numbers as written, so field order does not matter but names, values and array order
// do.
func jsonValue(t *testing.T, raw []byte) any {
	t.Helper()
	decoder := json.NewDecoder(bytes.NewReader(raw))
	decoder.UseNumber()
	var value any
	if err := decoder.Decode(&value); err != nil {
		t.Fatal(err)
	}
	return value
}

func recordJob[J jobs.Job](got *[]jobs.Job) func(context.Context, J) error {
	return func(_ context.Context, job J) error {
		*got = append(*got, job)
		return nil
	}
}

// definedJobTypes returns the values of the jobs.Type constants declared in the package sources in dir.
func definedJobTypes(t *testing.T, dir string) []jobs.Type {
	t.Helper()
	sources, err := filepath.Glob(filepath.Join(dir, "*.go"))
	if err != nil {
		t.Fatal(err)
	}
	var types []jobs.Type
	for _, source := range sources {
		file, err := parser.ParseFile(token.NewFileSet(), source, nil, 0)
		if err != nil {
			t.Fatal(err)
		}
		for _, decl := range file.Decls {
			constants, ok := decl.(*ast.GenDecl)
			if !ok || constants.Tok != token.CONST {
				continue
			}
			for _, spec := range constants.Specs {
				value := spec.(*ast.ValueSpec)
				typed := isIdent(value.Type, "Type")
				for _, expr := range value.Values {
					if call, ok := expr.(*ast.CallExpr); ok && isIdent(call.Fun, "Type") && len(call.Args) == 1 {
						typed, expr = true, call.Args[0]
					}
					if !typed {
						continue
					}
					literal, ok := expr.(*ast.BasicLit)
					if !ok || literal.Kind != token.STRING {
						t.Fatalf("%s: declare job type %s as a string literal", source, value.Names[0].Name)
					}
					name, err := strconv.Unquote(literal.Value)
					if err != nil {
						t.Fatal(err)
					}
					types = append(types, jobs.Type(name))
				}
			}
		}
	}
	return types
}

func isIdent(expr ast.Expr, name string) bool {
	ident, ok := expr.(*ast.Ident)
	return ok && ident.Name == name
}
