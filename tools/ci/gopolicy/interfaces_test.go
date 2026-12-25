package main

import "testing"

func TestInterfaces(t *testing.T) {
	runRuleCases(t, []ruleCase{
		{
			name: "named interface over one service",
			path: api + "features/identity/domain.go",
			source: "package identity\n\nimport \"context\"\n\n" +
				"type Reader interface{ Find(context.Context) error }\n\n" +
				"type ReadService struct{}\n\nfunc (*ReadService) Find(context.Context) error { return nil }\n",
			want: []string{"single-implementation"},
		},
		{
			name:   "named interface with an unexported method",
			path:   api + "features/logs/domain.go",
			source: "package logs\n\ntype store interface{ load() }\n",
			want:   []string{"single-implementation"},
		},
		{
			name: "embedded interfaces",
			path: api + "features/logs/domain.go",
			source: "package logs\n\nimport \"io\"\n\ntype Source interface{ io.Reader }\n\n" +
				"type Any interface{}\n",
			want: []string{"single-implementation"},
		},
		{
			name: "inline interfaces in a parameter, a result and a field",
			path: api + "features/logs/logs_service.go",
			source: "package logs\n\ntype Service struct{ lister interface{ List() } }\n\n" +
				"func NewService(lister interface{ List() }) interface{ List() } { return lister }\n\n" +
				"var _ interface{} = 1\n",
			want: []string{"single-implementation", "single-implementation", "single-implementation"},
		},
		{
			name: "inline interfaces in assertions and constraints",
			path: api + "features/logs/logs_service.go",
			source: "package logs\n\n" +
				"func timeout(err error) bool {\n\tt, ok := err.(interface{ Timeout() bool })\n" +
				"\treturn ok && t.Timeout()\n}\n\nfunc Max[T interface{ ~int | ~int64 }](a, b T) T { return a }\n",
		},
		{
			name:   "approved sealed union",
			path:   api + "features/logs/domain.go",
			source: "package logs\n\ntype Viewer interface{ isViewer() }\n",
		},
		{
			name:   "approved name in another package",
			path:   api + "features/posts/domain.go",
			source: "package posts\n\ntype Viewer interface{ isViewer() }\n",
			want:   []string{"single-implementation"},
		},
		{
			name:   "internal port",
			path:   api + "internal/featureflags/evaluator.go",
			source: "package featureflags\n\ntype BooleanProvider interface{ EvaluateBoolean() }\n",
		},
	})
}
