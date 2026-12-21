package e2e_test

import (
	"net/http"
	"testing"
)

func TestImmersionContestListLogs(t *testing.T) {
	t.Parallel()

	tests := []struct {
		description []string
		want        int
	}{
		{description: []string{"quoted", "tags"}, want: http.StatusOK},
		{description: []string{"minimum", "duration"}, want: http.StatusOK},
		{description: []string{"score", "provenance"}, want: http.StatusOK},
		{description: []string{"guest", "populated"}, want: http.StatusOK},
		{description: []string{"user", "populated"}, want: http.StatusOK},
		{description: []string{"user2", "populated"}, want: http.StatusOK},
		{description: []string{"admin", "populated"}, want: http.StatusOK},
		{description: []string{"unknown"}, want: http.StatusNotFound},
		{description: []string{"nil", "id"}, want: http.StatusNotFound},
		{description: []string{"invalid", "id"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "activity"}, want: http.StatusInternalServerError},
		{description: []string{"missing", "language"}, want: http.StatusOK},
		{description: []string{"missing", "local", "user"}, want: http.StatusOK},
		{description: []string{"deleted", "local", "user"}, want: http.StatusOK},
		{description: []string{"include", "deleted", "guest"}, want: http.StatusForbidden},
		{description: []string{"include", "deleted", "user"}, want: http.StatusForbidden},
		{description: []string{"include", "deleted", "user2"}, want: http.StatusForbidden},
		{description: []string{"include", "deleted", "admin"}, want: http.StatusOK},
		{description: []string{"explicit", "false"}, want: http.StatusOK},
		{description: []string{"empty"}, want: http.StatusOK},
		{description: []string{"page", "one"}, want: http.StatusOK},
		{description: []string{"out", "of", "range"}, want: http.StatusOK},
		{description: []string{"last", "page"}, want: http.StatusOK},
		{description: []string{"negative", "page"}, want: http.StatusBadRequest},
		{description: []string{"offset", "overflow"}, want: http.StatusOK},
		{description: []string{"wrapped", "offset"}, want: http.StatusOK},
		{description: []string{"maximum", "page"}, want: http.StatusOK},
		{description: []string{"default", "limit"}, want: http.StatusOK},
		{description: []string{"zero", "limit"}, want: http.StatusOK},
		{description: []string{"negative", "page", "size"}, want: http.StatusBadRequest},
		{description: []string{"capped", "limit"}, want: http.StatusOK},
		{description: []string{"second", "large", "page"}, want: http.StatusOK},
		{description: []string{"malformed", "page"}, want: http.StatusBadRequest},
		{description: []string{"malformed", "page", "size"}, want: http.StatusBadRequest},
		{description: []string{"malformed", "include", "deleted"}, want: http.StatusBadRequest},
		{description: []string{"malformed", "page", "overflow"}, want: http.StatusBadRequest},
		{description: []string{"filter", "user"}, want: http.StatusOK},
		{description: []string{"filter", "other", "user"}, want: http.StatusOK},
		{description: []string{"filter", "unknown", "user"}, want: http.StatusOK},
		{description: []string{"malformed", "user", "filter"}, want: http.StatusBadRequest},
		{description: []string{"private", "guest"}, want: http.StatusOK},
		{description: []string{"private", "user"}, want: http.StatusOK},
		{description: []string{"private", "admin"}, want: http.StatusOK},
		{description: []string{"deleted", "contest"}, want: http.StatusNotFound},
		{description: []string{"deleted", "contest", "admin"}, want: http.StatusNotFound},
		{description: []string{"missing", "owner"}, want: http.StatusNotFound},
		{description: []string{"invalid", "contest", "catalog"}, want: http.StatusOK},
		{description: []string{"filter", "language"}, want: http.StatusOK},
		{description: []string{"filter", "activity"}, want: http.StatusOK},
		{description: []string{"filter", "two", "activities"}, want: http.StatusOK},
		{description: []string{"filter", "tag"}, want: http.StatusOK},
		{description: []string{"filter", "tag", "case", "and", "whitespace"}, want: http.StatusOK},
		{description: []string{"filter", "two", "tags"}, want: http.StatusOK},
		{description: []string{"filter", "tags", "matching", "one", "log"}, want: http.StatusOK},
		{description: []string{"filter", "activity", "and", "tag"}, want: http.StatusOK},
		{description: []string{"filter", "comma", "tag"}, want: http.StatusOK},
		{description: []string{"filter", "no", "match"}, want: http.StatusOK},
		{description: []string{"filter", "user", "page"}, want: http.StatusOK},
		{description: []string{"filter", "user", "and", "language"}, want: http.StatusOK},
		{description: []string{"filter", "user", "and", "tag"}, want: http.StatusOK},
		{description: []string{"filter", "user", "include", "deleted", "admin"}, want: http.StatusOK},
		{description: []string{"malformed", "activity", "filter"}, want: http.StatusBadRequest},
		{description: []string{"activity", "filter", "below", "minimum"}, want: http.StatusBadRequest},
		{description: []string{"activity", "filter", "above", "maximum"}, want: http.StatusBadRequest},
		{description: []string{"too", "many", "tags"}, want: http.StatusBadRequest},
		{description: []string{"too", "many", "languages"}, want: http.StatusBadRequest},
		{description: []string{"long", "tag"}, want: http.StatusBadRequest},
		{description: []string{"nul", "language"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "utf8", "language"}, want: http.StatusBadRequest},
		{description: []string{"nul", "tag"}, want: http.StatusBadRequest},
		{description: []string{"invalid", "utf8", "tag"}, want: http.StatusBadRequest},
	}
	for _, test := range tests {
		name := APITestName("ImmersionContestListLogs", test.want, test.description...)
		t.Run(name, func(t *testing.T) {
			runScenarioCase(t, name, test.want,
				implementation{name: "tadoku-api", handler: api.handler},
			)
		})
	}
}
