package e2e_test

import (
	"net/http"
	"testing"
)

func TestProfileUserSignInsList(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"every", "method", "and", "family"}, want: http.StatusOK},
		{description: []string{"second", "page"}, want: http.StatusOK},
		{description: []string{"past", "the", "end"}, want: http.StatusOK},
		{description: []string{"offset", "overflow"}, want: http.StatusOK},
		{description: []string{"empty"}, want: http.StatusOK},
		{description: []string{"negative", "page"}, want: http.StatusBadRequest},
		{description: []string{"negative", "page", "size"}, want: http.StatusBadRequest},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
		{description: []string{"unknown", "user"}, want: http.StatusNotFound},
		{description: []string{"deleted", "user"}, want: http.StatusNotFound},
	}

	for _, test := range tests {
		name := APITestName("ProfileUserSignInsList", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
