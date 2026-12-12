package e2e_test

import (
	"net/http"
	"testing"
)

func TestProfileUserFindByID(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"admin"}, want: http.StatusOK},
		{description: []string{"banned", "user"}, want: http.StatusOK},
		{description: []string{"admin", "user"}, want: http.StatusOK},
		{description: []string{"invalid", "id"}, want: http.StatusBadRequest},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
		{description: []string{"unknown", "user"}, want: http.StatusNotFound},
		{description: []string{"deleted", "user"}, want: http.StatusOK},
		{description: []string{"deletion", "filed"}, want: http.StatusOK},
	}

	for _, test := range tests {
		name := APITestName("ProfileUserFindByID", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
