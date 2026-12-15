package e2e_test

import (
	"net/http"
	"testing"
)

func TestDeletePost(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"admin"}, want: http.StatusNoContent},
		{description: []string{"missing"}, want: http.StatusNoContent},
		{description: []string{"already", "deleted"}, want: http.StatusNoContent},
		{description: []string{"wrong", "namespace"}, want: http.StatusNoContent},
		{description: []string{"invalid", "utf8", "namespace"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "id"}, want: http.StatusBadRequest},
		{description: []string{"slug", "as", "id"}, want: http.StatusBadRequest},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
	}

	for _, test := range tests {
		name := APITestName("DeletePost", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
