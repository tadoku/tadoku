package e2e_test

import (
	"net/http"
	"testing"
)

func TestProfileUserDisplayNameUpdate(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"rename", "user"}, want: http.StatusNoContent},
		{description: []string{"rename", "banned", "user"}, want: http.StatusNoContent},
		{description: []string{"multibyte", "name"}, want: http.StatusNoContent},
		{description: []string{"blank", "name"}, want: http.StatusBadRequest},
		{description: []string{"short", "name"}, want: http.StatusBadRequest},
		{description: []string{"long", "name"}, want: http.StatusBadRequest},
		{description: []string{"nul", "name"}, want: http.StatusBadRequest},
		{description: []string{"long", "reason"}, want: http.StatusBadRequest},
		{description: []string{"nul", "reason"}, want: http.StatusBadRequest},
		{description: []string{"missing", "name"}, want: http.StatusBadRequest},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
		{description: []string{"banned", "admin"}, want: http.StatusForbidden},
		{description: []string{"unknown", "user"}, want: http.StatusNotFound},
		{description: []string{"deletion", "in", "progress"}, want: http.StatusConflict},
	}

	for _, test := range tests {
		name := APITestName("ProfileUserDisplayNameUpdate", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
