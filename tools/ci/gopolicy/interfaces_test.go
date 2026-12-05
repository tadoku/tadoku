package main

import (
	"go/parser"
	"go/token"
	"slices"
	"strings"
	"testing"
)

func TestInterfaces(t *testing.T) {
	const reader = "package identity\n\nimport \"context\"\n\n" +
		"type Reader interface{ Find(context.Context) error }\n\n" +
		"type ReadService struct{}\n\nfunc (*ReadService) Find(context.Context) error { return nil }\n"
	const consumer = "package authz\n\n" +
		"import \"github.com/tadoku/tadoku/services/tadoku-api/features/identity\"\n\n" +
		"type Service struct{ users identity.Reader }\n\n" +
		"func NewService(users identity.Reader) *Service { return &Service{users: users} }\n"
	const fake = "package identity\n\nimport \"context\"\n\n" +
		"type fakeReader struct{}\n\nfunc (fakeReader) Find(context.Context) error { return nil }\n"
	const second = "package identity\n\nimport \"context\"\n\n" +
		"type CachedReader struct{}\n\nfunc (CachedReader) Find(context.Context) error { return nil }\n"
	for _, test := range []struct {
		name  string
		files map[string]string
		want  []string
	}{
		{
			name: "single implementation",
			files: map[string]string{
				"services/tadoku-api/features/identity/domain.go":         reader,
				"services/tadoku-api/features/authz/authz_service.go":     consumer,
				"services/tadoku-api/features/identity/reader_test.go":    fake,
				"services/tadoku-api/features/identity/unrelated_test.go": second,
			},
			want: []string{"single-implementation"},
		},
		{
			name: "same method name with another signature",
			files: map[string]string{
				"services/tadoku-api/features/identity/domain.go": reader,
				"services/tadoku-api/transport/http/recorder.go": "package http\n\n" +
					"type recorder struct{}\n\nfunc (*recorder) Find(body []byte) (int, error) { return 0, nil }\n",
			},
			want: []string{"single-implementation"},
		},
		{
			name: "same method shape with other types",
			files: map[string]string{
				"services/tadoku-api/features/identity/domain.go": reader,
				"services/tadoku-api/features/logs/logs_service.go": "package logs\n\nimport \"context\"\n\n" +
					"type Service struct{}\n\nfunc (*Service) Find(context.Context) bool { return false }\n",
			},
			want: []string{"single-implementation"},
		},
		{
			name: "inline interface parameter",
			files: map[string]string{
				"services/tadoku-api/features/logs/logs_service.go": "package logs\n\n" +
					"func NewService(lister interface{ List() }) {}\n\nvar _ interface{} = 1\n",
			},
			want: []string{"single-implementation"},
		},
		{
			name: "embedded standard library interface",
			files: map[string]string{
				"services/tadoku-api/features/logs/domain.go": "package logs\n\nimport \"io\"\n\n" +
					"type Source interface {\n\tio.Reader\n\tLabel() string\n}\n",
			},
			want: []string{"single-implementation"},
		},
		{
			name: "same type name from another package",
			files: map[string]string{
				"services/tadoku-api/features/logs/domain.go": "package logs\n\n" +
					"type ID string\n\ntype Finder interface{ Find(ID) }\n\n" +
					"type Service struct{}\n\nfunc (*Service) Find(ID) {}\n",
				"services/tadoku-api/features/posts/posts_service.go": "package posts\n\n" +
					"type ID string\n\ntype Service struct{}\n\nfunc (*Service) Find(ID) {}\n",
			},
			want: []string{"single-implementation"},
		},
		{
			name: "qualified and local spelling of one type",
			files: map[string]string{
				"services/tadoku-api/features/logs/domain.go": "package logs\n\n" +
					"type ID string\n\ntype Finder interface{ Find(ID) }\n\n" +
					"type Service struct{}\n\nfunc (*Service) Find(ID) {}\n",
				"services/tadoku-api/app/api/logs.go": "package api\n\n" +
					"import \"github.com/tadoku/tadoku/services/tadoku-api/features/logs\"\n\n" +
					"type finder struct{}\n\nfunc (finder) Find(logs.ID) {}\n",
			},
		},
		{
			name: "test support doubles do not count",
			files: map[string]string{
				"services/tadoku-api/features/identity/domain.go": reader,
				"services/tadoku-api/internal/testidentity/fake.go": strings.Replace(
					second, "package identity", "package testidentity", 1,
				),
			},
			want: []string{"single-implementation"},
		},
		{
			name: "inline interfaces in assertions and constraints",
			files: map[string]string{
				"services/tadoku-api/features/logs/logs_service.go": "package logs\n\n" +
					"func timeout(err error) bool {\n\tt, ok := err.(interface{ Timeout() bool })\n" +
					"\treturn ok && t.Timeout()\n}\n\nfunc Max[T interface{ ~int | ~int64 }](a, b T) T { return a }\n",
			},
		},
		{
			name: "embedded interfaces",
			files: map[string]string{
				"services/tadoku-api/features/identity/domain.go": "package identity\n\nimport \"context\"\n\n" +
					"type Finder interface{ Find(context.Context) error }\n\n" +
					"type Reader interface {\n\tFinder\n\tList()\n}\n",
				"services/tadoku-api/features/identity/read.go": "package identity\n\nimport \"context\"\n\n" +
					"type ReadService struct{}\n\nfunc (*ReadService) Find(context.Context) error { return nil }\n\n" +
					"func (*ReadService) List() {}\n\ntype Lookup struct{}\n\n" +
					"func (Lookup) Find(context.Context) error { return nil }\n",
			},
			want: []string{"single-implementation"},
		},
		{
			name: "two implementations",
			files: map[string]string{
				"services/tadoku-api/features/identity/domain.go":     reader,
				"services/tadoku-api/features/identity/cached.go":     second,
				"services/tadoku-api/features/authz/authz_service.go": consumer,
			},
		},
		{
			name: "unexported method from another package",
			files: map[string]string{
				"services/tadoku-api/features/logs/domain.go": "package logs\n\n" +
					"type Viewer interface{ isViewer() }\n\ntype GuestViewer struct{}\n\n" +
					"func (GuestViewer) isViewer() {}\n",
				"services/tadoku-api/features/posts/domain.go": "package posts\n\n" +
					"type Viewer struct{}\n\nfunc (Viewer) isViewer() {}\n",
			},
			want: []string{"single-implementation"},
		},
		{
			name: "sealed union",
			files: map[string]string{
				"services/tadoku-api/features/logs/domain.go": "package logs\n\n" +
					"type Viewer interface{ isViewer() }\n\ntype GuestViewer struct{}\n\n" +
					"func (GuestViewer) isViewer() {}\n\ntype UserViewer struct{}\n\n" +
					"func (*UserViewer) isViewer() {}\n",
			},
		},
		{
			name: "internal port with one adapter",
			files: map[string]string{
				"services/tadoku-api/internal/featureflags/evaluator.go": "package featureflags\n\n" +
					"type BooleanProvider interface{ EvaluateBoolean() }\n\n" +
					"func NewEvaluator(provider BooleanProvider) {}\n",
				"services/tadoku-api/infra/flipt/provider.go": "package flipt\n\n" +
					"type Provider struct{}\n\nfunc (*Provider) EvaluateBoolean() {}\n",
				"services/tadoku-api/features/logs/logs_service.go": "package logs\n\n" +
					"import \"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags\"\n\n" +
					"func NewService(flags featureflags.BooleanProvider) {}\n",
			},
		},
		{
			name: "approved provider boundary",
			files: map[string]string{
				"services/tadoku-api/features/email/email_service.go": "package email\n\n" +
					"type Sender interface{ Send() }\n\nfunc NewService(sender Sender) {}\n",
				"services/tadoku-api/infra/smtp/smtp.go": "package smtp\n\ntype Sender struct{}\n\n" +
					"func (*Sender) Send() {}\n",
			},
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			index := newInterfaceIndex()
			fset := token.NewFileSet()
			for rel, source := range test.files {
				file, err := parser.ParseFile(fset, rel, source, 0)
				if err != nil {
					t.Fatal(err)
				}
				index.add(rel, fset, file)
			}

			var got []string
			var out strings.Builder
			index.report(func(location, rule, message string) {
				got = append(got, rule)
				out.WriteString(location + ": " + message + "\n")
			})
			slices.Sort(got)

			if !slices.Equal(got, test.want) {
				t.Errorf("rules = %q, want %q; output:\n%s", got, test.want, out.String())
			}
		})
	}
}
