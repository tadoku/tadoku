package e2e_test

import (
	"net/http"
	"testing"
)

func TestProfileUserAuditEventsList(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"subject", "all"}, want: http.StatusOK},
		{description: []string{"subject", "bans"}, want: http.StatusOK},
		{description: []string{"subject", "deletion"}, want: http.StatusOK},
		{description: []string{"actor", "all"}, want: http.StatusOK},
		{description: []string{"detach", "actor"}, want: http.StatusOK},
		{description: []string{"actor", "renames"}, want: http.StatusOK},
		{description: []string{"log", "corrections"}, want: http.StatusOK},
		{description: []string{"actor", "corrections"}, want: http.StatusOK},
		{description: []string{"corrections", "default", "omitted"}, want: http.StatusOK},
		{description: []string{"subject", "by", "target"}, want: http.StatusOK},
		{description: []string{"actor", "is", "subject"}, want: http.StatusOK},
		{description: []string{"empty", "all"}, want: http.StatusOK},
		{description: []string{"empty", "bans"}, want: http.StatusOK},
		{description: []string{"empty", "deletion"}, want: http.StatusOK},
		{description: []string{"second", "page"}, want: http.StatusOK},
		{description: []string{"past", "the", "end"}, want: http.StatusOK},
		{description: []string{"negative", "page"}, want: http.StatusBadRequest},
		{description: []string{"unknown", "category"}, want: http.StatusBadRequest},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
		{description: []string{"unknown", "user"}, want: http.StatusNotFound},
		{description: []string{"deleted", "user"}, want: http.StatusOK},
	}

	for _, test := range tests {
		name := APITestName("ProfileUserAuditEventsList", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
