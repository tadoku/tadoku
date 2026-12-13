package e2e_test

import (
	"net/http"
	"testing"
)

func TestProfileUsersList(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"admin"}, want: http.StatusOK},
		{description: []string{"pagination"}, want: http.StatusOK},
		{description: []string{"page", "past", "end"}, want: http.StatusOK},
		{description: []string{"search"}, want: http.StatusOK},
		{description: []string{"search", "pagination"}, want: http.StatusOK},
		{description: []string{"empty", "search"}, want: http.StatusOK},
		{description: []string{"negative", "page", "size"}, want: http.StatusBadRequest},
		{description: []string{"nul", "search"}, want: http.StatusBadRequest},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
	}

	for _, test := range tests {
		name := APITestName("ProfileUsersList", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
