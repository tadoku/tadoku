package e2e_test

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"strings"
	"testing"
)

func TestRequestTextBoundary(t *testing.T) {
	createPage := APITestName("CreatePage", http.StatusCreated, "admin")
	listVersions := APITestName("ListPostVersions", http.StatusOK, "admin")
	listPosts := APITestName("ListPosts", http.StatusOK, "guest")
	callback := APITestName("AuthzProxyProxyAdminCheck", http.StatusOK, "admin")
	versions := func(namespace string) string {
		return "/content/posts/" + namespace + "/11111111-1111-4111-8111-111111111111/versions"
	}
	page := func(title, rest string) string {
		return `{"slug":"new-page","html":"<p>Hello</p>","title":"` + title + `"` + rest + `}`
	}

	tests := []struct {
		name    string
		fixture string
		path    string
		query   string
		body    string
		want    int
	}{
		{name: "NUL in path", fixture: listVersions, path: versions("ma%00in"), want: 400},
		{name: "invalid UTF-8 in path", fixture: listVersions, path: versions("ma%FFin"), want: 400},
		{name: "NUL in undeclared query value", fixture: listPosts, query: "other=%00", want: 400},
		{name: "invalid UTF-8 in undeclared query value", fixture: listPosts, query: "other=%C3", want: 400},
		{name: "NUL in query name", fixture: listPosts, query: "a%00b=1", want: 400},
		{name: "unescaped invalid UTF-8 in query", fixture: listPosts, query: "other=\xff", want: 400},
		{name: "character split over repeated query values", fixture: listPosts, query: "a=%C3&a=%A9", want: 400},
		{name: "valid text in query", fixture: listPosts, query: "other=%E6%9C%AC", want: 200},
		{name: "NUL in JSON string", fixture: createPage, body: page(`New\u0000page`, ""), want: 400},
		{name: "invalid UTF-8 in JSON string", fixture: createPage, body: page("New\xffpage", ""), want: 400},
		{
			name:    "NUL in nested undeclared JSON string",
			fixture: createPage,
			body:    page("New page", `,"other":[{"deep":"a\u0000"}]`),
			want:    400,
		},
		{name: "NUL in JSON name", fixture: createPage, body: page("New page", `,"a\u0000":1`), want: 400},
		{name: "escaped backslash before u0000", fixture: createPage, body: page(`New \\u0000 page`, ""), want: 201},
		{name: "valid text in JSON string", fixture: createPage, body: page("本 📖", ""), want: 201},
		{
			name:    "oversized body with NUL",
			fixture: createPage,
			body:    page(`\u0000`, strings.Repeat(" ", documentedContentRequestBodyLimit)),
			want:    413,
		},
		{name: "NUL in callback JSON string", fixture: callback, body: `{"subject":"a\u0000"}`, want: 400},
		{
			name:    "rejected token before NUL in query",
			fixture: APITestName("Authentication", http.StatusUnauthorized, "expired"),
			query:   "other=%00",
			want:    401,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			directory := filepath.Join("testdata", test.fixture)
			api.reset(t, directory)
			request := readHTTPRequest(t, directory)
			if test.body != "" {
				request = fixtureRequestWithBody(t, directory, test.body)
			}
			if test.path != "" {
				parsed, err := request.URL.Parse(test.path)
				if err != nil {
					t.Fatal(err)
				}
				request.URL = parsed
			}
			if test.query != "" {
				request.URL.RawQuery = test.query
			}
			response := httptest.NewRecorder()

			atFixtureInstant(t, func() { api.handler.ServeHTTP(response, request) })

			if response.Code != test.want {
				t.Errorf("status=%d, want %d; body=%q", response.Code, test.want, response.Body)
			}
		})
	}
}

// TestRequestTextBoundaryThroughGateway covers the v1 error format, and that a hidden route stays hidden.
func TestRequestTextBoundaryThroughGateway(t *testing.T) {
	g := startOAuthGateway(t)
	user := g.user(true)
	read, write := bearer(g.issue(user, "logs:read")), bearer(g.issue(user, "logs:write"))

	const nulLog = `{"language_code":"jpn","activity_id":1,"duration_seconds":60,"tags":["a\u0000"]}`
	g.check("v1 query", "GET", "/api/v1/logs?other=%00", read, "", "", 400, `{"error":"invalid_request"}`)
	g.check("v1 body", "POST", "/api/v1/logs", write, "", nulLog, 400, `{"error":"invalid_request"}`)
	g.check("v1 body without the scope", "POST", "/api/v1/logs", read, "", nulLog, 403, `"insufficient_scope"`)

	g.check("hidden account route", "GET", "/api/internal/identity/oauth/apps?other=%00", "", "", "", 404, "")
}

// TestV1OversizedBody proves an oversized /api/v1 JSON body answers 413 with an empty body after admission, matching
// writeRequestError and the OAuth protocol handler.
func TestV1OversizedBody(t *testing.T) {
	g := startOAuthGateway(t)
	user := g.user(true)
	read, write := bearer(g.issue(user, "logs:read")), bearer(g.issue(user, "logs:write"))
	oversized := `{"language_code":"jpn","activity_id":1,"amount":1,"unit_key":"pages","padding":"` +
		strings.Repeat("a", documentedRequestBodyLimit) + `"}`

	g.check("v1 oversized body without the scope", "POST", "/api/v1/logs", read, "", oversized, 403,
		`"insufficient_scope"`)
	_, got := g.check("v1 oversized body", "POST", "/api/v1/logs", write, "", oversized,
		http.StatusRequestEntityTooLarge, "")
	if got != "" {
		t.Errorf("v1 oversized body: body=%q, want empty", got)
	}
}
