package main

import "testing"

func TestAnalyzeErrorRules(t *testing.T) {
	runRuleCases(t, []ruleCase{
		{
			name: "error formatted with %v",
			path: api + "infra/fliptmanagement/client.go",
			source: "package fliptmanagement\n\nimport (\n\t\"errors\"\n\t\"fmt\"\n)\n\n" +
				"var ErrUnavailable = errors.New(\"flipt down\")\n\n" +
				"func f(err error) error { return fmt.Errorf(\"%w: %v\", ErrUnavailable, err) }\n" +
				"func g() error { return fmt.Errorf(\"not found: %d\", 1) }\n",
			want: []string{"error-wrapping", "error-wrapping"},
		},
		{
			name: "error wrapped with %w",
			path: api + "infra/fliptmanagement/client.go",
			source: "package fliptmanagement\n\nimport \"fmt\"\n\n" +
				"func f(err error, key string) error { return fmt.Errorf(\"read %s: %w\", key, err) }\n",
		},
		{
			name: "computed and sentinel validation errors",
			path: api + "features/logs/domain.go",
			source: "package logs\n\nimport \"github.com/tadoku/tadoku/services/tadoku-api/internal/errx\"\n\n" +
				"var ErrBadTitle = errx.NewInvalidInputError(\"bad title\")\n\n" +
				"type ValidationError struct{}\n\nfunc (ValidationError) Error() string { return \"\" }\n",
			want: []string{"validation-error", "validation-error"},
		},
		{
			name: "worker classification error types",
			path: api + "app/worker/dispatch.go",
			source: "package worker\n\ntype permanentError struct{}\n\n" +
				"func (*permanentError) Error() string { return \"\" }\n",
		},
		{
			name: "vague validation names",
			path: api + "features/authz/authz_service.go",
			source: "package authz\n\ntype R struct{}\n\n" +
				"func ValidateRole(r R) (R, error) { return r, nil }\nfunc SanitizeRole(r R) R { return r }\n" +
				"func cleanRole(r R) R { return r }\n",
			want: []string{"validation-naming", "validation-naming", "validation-naming"},
		},
		{
			name:   "validated value helper",
			path:   api + "features/posts/posts_service.go",
			source: "package posts\n\nfunc validatedTitle(title string) (string, error) { return title, nil }\n",
		},
		{
			name: "validate and normalize",
			path: api + "features/authz/authz_service.go",
			source: "package authz\n\ntype R struct{}\n\n" +
				"func ValidateRole(r R) error { return nil }\nfunc NormalizeRole(r R) R { return r }\n",
		},
		{
			name:   "domain error outside domain.go",
			path:   api + "features/identity/identity_throttle_store.go",
			source: "package identity\n\nimport \"errors\"\n\nvar errCountersUnavailable = errors.New(\"x\")\n",
			want:   []string{"feature-errors"},
		},
		{
			name: "domain errors in two var blocks",
			path: api + "features/identity/domain.go",
			source: "package identity\n\nimport \"errors\"\n\nvar (\n\tErrA = errors.New(\"a\")\n" +
				"\tErrB = errors.New(\"b\")\n)\n\n" +
				"var ErrC = errors.New(\"c\")\n",
			want: []string{"feature-errors"},
		},
		{
			name: "domain errors in one var block",
			path: api + "features/identity/domain.go",
			source: "package identity\n\nimport \"errors\"\n\nvar (\n\tErrA = errors.New(\"a\")\n" +
				"\tErrB = errors.New(\"b\")\n)\n\nvar limit = 3\n",
		},
	})
}
