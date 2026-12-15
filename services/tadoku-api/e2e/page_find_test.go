package e2e_test

import (
	"net/http"
	"testing"
)

func TestFindPageBySlug(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"guest"}, want: http.StatusOK},
		{description: []string{"publication", "boundary"}, want: http.StatusOK},
		{description: []string{"draft", "slug"}, want: http.StatusNotFound},
		{description: []string{"scheduled", "slug"}, want: http.StatusNotFound},
		{description: []string{"wrong", "namespace"}, want: http.StatusNotFound},
		{description: []string{"deleted"}, want: http.StatusNotFound},
		{description: []string{"missing", "content"}, want: http.StatusNotFound},
		{description: []string{"admin", "draft", "id"}, want: http.StatusOK},
		{description: []string{"guest", "id"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin", "id"}, want: http.StatusForbidden},
		{description: []string{"uuid", "slug", "priority"}, want: http.StatusOK},
		{description: []string{"nul", "slug"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "utf8", "namespace"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "utf8", "namespace", "id"}, want: http.StatusBadRequest},
	}

	for _, test := range tests {
		name := APITestName("FindPageBySlug", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
