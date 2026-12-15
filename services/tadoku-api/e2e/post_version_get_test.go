package e2e_test

import (
	"net/http"
	"testing"
)

func TestGetPostVersion(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"first", "version"}, want: http.StatusOK},
		{description: []string{"tied", "timestamps"}, want: http.StatusOK},
		{description: []string{"latest", "version"}, want: http.StatusOK},
		{description: []string{"draft", "empty", "content"}, want: http.StatusOK},
		{description: []string{"scheduled"}, want: http.StatusOK},
		{description: []string{"invalid", "post", "id"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "content", "id"}, want: http.StatusBadRequest},
		{description: []string{"missing", "post"}, want: http.StatusNotFound},
		{description: []string{"missing", "version"}, want: http.StatusNotFound},
		{description: []string{"wrong", "post"}, want: http.StatusNotFound},
		{description: []string{"wrong", "namespace"}, want: http.StatusNotFound},
		{description: []string{"invalid", "utf8", "namespace"}, want: http.StatusBadRequest},
		{description: []string{"deleted"}, want: http.StatusNotFound},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
	}

	for _, test := range tests {
		name := APITestName("GetPostVersion", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
