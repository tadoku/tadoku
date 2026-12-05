package e2e_test

import (
	"net/http"
	"net/http/httptest"
	"strings"
	"testing"
)

func TestContentReplaceQueuedBehindContentChangeKeepsItsTitle(t *testing.T) {
	const id = "11111111-1111-4111-8111-111111111111"

	tests := []struct {
		name   string
		path   string
		body   string
		holder string
		stored string
	}{
		{
			name:   "post",
			path:   "/content/posts/main/" + id,
			body:   "content",
			holder: "select 1 from posts where id = $1 for update",
			stored: "select p.slug, c.title from posts p join posts_content c on c.id = p.current_content_id where p.id = $1",
		},
		{
			name:   "page",
			path:   "/content/pages/main/" + id,
			body:   "html",
			holder: "select 1 from pages where id = $1 for update",
			stored: "select p.slug, c.title from pages p join pages_content c on c.id = p.current_content_id where p.id = $1",
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			resetJourney(t, api, "testdata/journeys/ContentConcurrentReplace")
			tokens, err := loadCast([]step{{as: admin}})
			if err != nil {
				t.Fatal(err)
			}
			put := func(slug, title string) *http.Request {
				body := `{"slug":"` + slug + `","title":"` + title + `","` + test.body + `":"Revised ` + test.body + `",` +
					`"published_at":"2026-09-11T12:00:00Z"}`
				request := httptest.NewRequest(http.MethodPut, test.path, strings.NewReader(body))
				request.Header.Set("Content-Type", "application/json")
				authorize(request, admin, tokens)
				return request
			}
			retitle := put("first-post", "Writer X title")
			rename := put("writer-y-slug", "Revised title")
			holder := holdRow(t, test.holder, id)

			atFixtureInstant(t, func() {
				retitled := serveAsync(retitle)
				waitForLockWaiters(t, 1, retitled)
				renamed := serveAsync(rename)
				waitForLockWaiters(t, 2, renamed)

				if err := holder.Commit(t.Context()); err != nil {
					t.Fatal(err)
				}
				requireBody(t, <-retitled, http.StatusOK, `"title":"Writer X title"`)
				requireBody(t, <-renamed, http.StatusOK, `"slug":"writer-y-slug","title":"Revised title"`)
			})

			var slug, title string
			if err := api.db.Pool.QueryRow(t.Context(), test.stored, id).Scan(&slug, &title); err != nil {
				t.Fatal(err)
			}
			if slug != "writer-y-slug" || title != "Revised title" {
				t.Errorf(
					"stored = (%q, %q), want the last PUT in full (%q, %q)",
					slug,
					title,
					"writer-y-slug",
					"Revised title",
				)
			}
		})
	}
}
