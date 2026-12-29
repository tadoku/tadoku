package e2e_test

import (
	"net/http"
	"testing"
)

func TestUpdatePost(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"replace", "fields"}, want: http.StatusOK},
		{description: []string{"title", "only"}, want: http.StatusOK},
		{description: []string{"content", "only"}, want: http.StatusOK},
		{description: []string{"metadata", "only"}, want: http.StatusOK},
		{description: []string{"null", "published", "at"}, want: http.StatusOK},
		{description: []string{"omitted", "published", "at"}, want: http.StatusOK},
		{description: []string{"offset", "date"}, want: http.StatusOK},
		{description: []string{"schedule", "publication"}, want: http.StatusOK},
		{description: []string{"update", "draft"}, want: http.StatusOK},
		{description: []string{"whitespace", "fields"}, want: http.StatusOK},
		{description: []string{"missing", "slug"}, want: http.StatusBadRequest},
		{description: []string{"missing", "title"}, want: http.StatusBadRequest},
		{description: []string{"nul", "title"}, want: http.StatusBadRequest},
		{description: []string{"missing", "content"}, want: http.StatusBadRequest},
		{description: []string{"single", "rune", "slug"}, want: http.StatusBadRequest},
		{description: []string{"dot", "dot", "slug"}, want: http.StatusBadRequest},
		{description: []string{"uppercase", "slug"}, want: http.StatusBadRequest},
		{description: []string{"slash", "slug"}, want: http.StatusBadRequest},
		{description: []string{"malformed", "json"}, want: http.StatusBadRequest},
		{description: []string{"malformed", "date"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "id"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "body", "id"}, want: http.StatusBadRequest},
		{description: []string{"zero", "id"}, want: http.StatusBadRequest},
		{description: []string{"empty", "body"}, want: http.StatusBadRequest},
		{description: []string{"null", "body"}, want: http.StatusBadRequest},
		{description: []string{"malformed", "json", "guest"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "id", "guest"}, want: http.StatusBadRequest},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"guest", "empty", "body"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
		{description: []string{"non", "admin", "invalid", "fields"}, want: http.StatusForbidden},
		{description: []string{"non", "admin", "empty", "body"}, want: http.StatusForbidden},
		{description: []string{"not", "found"}, want: http.StatusNotFound},
		{description: []string{"wrong", "namespace"}, want: http.StatusNotFound},
		{description: []string{"deleted"}, want: http.StatusNotFound},
		{description: []string{"duplicate", "slug", "content"}, want: http.StatusConflict},
		{description: []string{"duplicate", "slug", "metadata"}, want: http.StatusConflict},
	}

	for _, test := range tests {
		name := APITestName("UpdatePost", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
