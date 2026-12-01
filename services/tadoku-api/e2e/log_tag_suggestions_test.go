package e2e_test

import (
	"net/http"
	"testing"
)

func TestImmersionLogTagSuggestions(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"default_only_nsfw"}, want: http.StatusOK},
		{description: []string{"nsfw_history_last"}, want: http.StatusOK},
		{description: []string{"nsfw_history_filtered"}, want: http.StatusOK},
		{description: []string{"empty_history"}, want: http.StatusOK},
		{description: []string{"empty_query"}, want: http.StatusOK},
		{description: []string{"omitted_query"}, want: http.StatusOK},
		{description: []string{"matching_case"}, want: http.StatusOK},
		{description: []string{"duplicate_youtube_default"}, want: http.StatusOK},
		{description: []string{"default_only_youtube"}, want: http.StatusOK},
		{description: []string{"nonmatching"}, want: http.StatusOK},
		{description: []string{"frequency_and_ties"}, want: http.StatusOK},
		{description: []string{"underscore_wildcard"}, want: http.StatusOK},
		{description: []string{"wildcard_with_text"}, want: http.StatusOK},
		{description: []string{"escaped_percent"}, want: http.StatusOK},
		{description: []string{"space_not_trimmed"}, want: http.StatusOK},
		{description: []string{"other_user"}, want: http.StatusOK},
		{description: []string{"limit_with_default"}, want: http.StatusOK},
		{description: []string{"limit_without_default"}, want: http.StatusOK},
		{description: []string{"default_fill_to_limit"}, want: http.StatusOK},
		{description: []string{"guest"}, want: http.StatusUnauthorized},
		{description: []string{"nul_query"}, want: http.StatusBadRequest},
		{description: []string{"invalid_utf8_query"}, want: http.StatusBadRequest},
	}
	for _, test := range tests {
		name := APITestName("ImmersionLogTagSuggestions", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want,
				implementation{name: "tadoku-api", handler: api.handler},
			)
		})
	}
}
