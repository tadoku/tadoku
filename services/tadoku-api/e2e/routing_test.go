package e2e_test

import (
	"net/http"
	"net/http/httptest"
	"path/filepath"
	"testing"
)

func TestRouterRefusesUnknownPathsAndMethods(t *testing.T) {
	for _, test := range []struct {
		name   string
		method string
		path   string
		status int
	}{
		{
			name:   "unimplemented paths are not found",
			method: http.MethodGet,
			path:   "/content/flags/example",
			status: http.StatusNotFound,
		},
		{
			name:   "unsupported methods are rejected",
			method: http.MethodPost,
			path:   "/content/announcements/main/active",
			status: http.StatusMethodNotAllowed,
		},
		{
			name:   "the admin check does not serve HEAD",
			method: http.MethodHead,
			path:   "/authz/internal/v1/proxy/admin-check",
			status: http.StatusMethodNotAllowed,
		},
		{
			name:   "the admin check serves no path below it",
			method: http.MethodPost,
			path:   "/authz/internal/v1/proxy/admin-check/extra",
			status: http.StatusNotFound,
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			response := httptest.NewRecorder()
			api.handler.ServeHTTP(response, httptest.NewRequest(test.method, test.path, nil))
			if response.Code != test.status {
				t.Errorf("status=%d, want %d", response.Code, test.status)
			}
		})
	}
}

func TestCallbackCredentialDoesNotAuthenticateBusinessRoutes(t *testing.T) {
	request := httptest.NewRequest(http.MethodGet, "/content/announcements/main/active", nil)
	request.Header.Set("Authorization", "Bearer "+callbackToken)
	response := httptest.NewRecorder()

	api.handler.ServeHTTP(response, request)

	if response.Code != http.StatusUnauthorized {
		t.Errorf("status=%d, want %d", response.Code, http.StatusUnauthorized)
	}
}

func TestHeadUsesGetRoute(t *testing.T) {
	dir := filepath.Join("testdata", APITestName("ListActiveAnnouncements", http.StatusOK, "guest"))
	api.reset(t, dir)
	request := readHTTPRequest(t, dir)
	defer request.Body.Close()
	request.Method = http.MethodHead
	response := httptest.NewRecorder()

	atFixtureInstant(t, func() { api.handler.ServeHTTP(response, request) })

	if response.Code != http.StatusOK {
		t.Errorf("status=%d, want %d", response.Code, http.StatusOK)
	}
}
