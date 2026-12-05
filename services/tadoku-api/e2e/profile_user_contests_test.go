package e2e_test

import (
	"net/http"
	"testing"
)

func TestProfileUserContestsParticipating(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"admin"}, want: http.StatusOK},
		{description: []string{"empty"}, want: http.StatusOK},
		{description: []string{"empty", "with", "organizing"}, want: http.StatusOK},
		{description: []string{"page", "size", "above", "cap"}, want: http.StatusOK},
		{description: []string{"second", "page", "default", "size"}, want: http.StatusOK},
		{description: []string{"page", "past", "end"}, want: http.StatusOK},
		{description: []string{"offset", "overflow"}, want: http.StatusOK},
		{description: []string{"invalid", "id"}, want: http.StatusBadRequest},
		{description: []string{"negative", "page"}, want: http.StatusBadRequest},
		{description: []string{"negative", "page", "size"}, want: http.StatusBadRequest},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
		{description: []string{"unknown", "user"}, want: http.StatusNotFound},
		{description: []string{"deleted", "user"}, want: http.StatusNotFound},
	}

	for _, test := range tests {
		name := APITestName("ProfileUserContestsParticipating", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}

func TestProfileUserContestsOrganizing(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"admin"}, want: http.StatusOK},
		{description: []string{"empty"}, want: http.StatusOK},
		{description: []string{"empty", "with", "participating"}, want: http.StatusOK},
		{description: []string{"first", "page", "has", "next", "page", "token"}, want: http.StatusOK},
		{description: []string{"last", "page", "has", "empty", "next", "page", "token"}, want: http.StatusOK},
		{description: []string{"page", "past", "end"}, want: http.StatusOK},
		{description: []string{"offset", "overflow"}, want: http.StatusOK},
		{description: []string{"invalid", "id"}, want: http.StatusBadRequest},
		{description: []string{"negative", "page"}, want: http.StatusBadRequest},
		{description: []string{"negative", "page", "size"}, want: http.StatusBadRequest},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"non", "admin"}, want: http.StatusForbidden},
		{description: []string{"unknown", "user"}, want: http.StatusNotFound},
		{description: []string{"deleted", "user"}, want: http.StatusNotFound},
	}

	for _, test := range tests {
		name := APITestName("ProfileUserContestsOrganizing", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want, implementation{name: "tadoku-api", handler: api.handler})
		})
	}
}
