package main

import (
	"bytes"
	"encoding/base64"
	"encoding/json"
	"fmt"
	"net/http"
	"net/http/httptest"
	"testing"
	"time"
)

func TestServiceAccountAuthorizer(t *testing.T) {
	tests := []struct {
		name   string
		body   string
		status int
	}{
		{
			name:   "exact principal",
			body:   `{"subject":"system:serviceaccount:tdk-dev-tadoku-api:tadoku-api","expected_subject":"system:serviceaccount:tdk-dev-tadoku-api:tadoku-api"}`,
			status: http.StatusOK,
		},
		{
			name:   "wrong namespace",
			body:   `{"subject":"system:serviceaccount:other:tadoku-api","expected_subject":"system:serviceaccount:tdk-dev-tadoku-api:tadoku-api"}`,
			status: http.StatusForbidden,
		},
		{
			name:   "wrong service account",
			body:   `{"subject":"system:serviceaccount:tdk-dev-tadoku-api:other","expected_subject":"system:serviceaccount:tdk-dev-tadoku-api:tadoku-api"}`,
			status: http.StatusForbidden,
		},
		{
			name:   "malformed principal",
			body:   `{"subject":"tadoku-api","expected_subject":"tadoku-api"}`,
			status: http.StatusForbidden,
		},
		{
			name:   "missing subject",
			body:   `{"expected_subject":"system:serviceaccount:tdk-dev-tadoku-api:tadoku-api"}`,
			status: http.StatusForbidden,
		},
		{
			name:   "invalid JSON",
			body:   `{`,
			status: http.StatusBadRequest,
		},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			request := httptest.NewRequest(
				http.MethodPost,
				"/authorize-service-account",
				bytes.NewBufferString(test.body),
			)
			recorder := httptest.NewRecorder()

			newServiceAccountAuthorizer().ServeHTTP(recorder, request)

			if recorder.Code != test.status {
				t.Errorf("status = %d, want %d", recorder.Code, test.status)
			}
		})
	}
}

func TestTokenResponseUsesReflectedJWTExpiry(t *testing.T) {
	now := time.Date(2026, 8, 31, 16, 0, 0, 0, time.UTC)
	payload := base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprintf(`{"exp":%d}`, now.Add(15*time.Minute).Unix())))
	token := "header." + payload + ".signature"

	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("X-Id-Token", token)
	recorder := httptest.NewRecorder()

	newTokenHandler(func() time.Time { return now }).ServeHTTP(recorder, request)

	if recorder.Code != http.StatusOK {
		t.Fatalf("recorder.Code = %v, want %v", recorder.Code, http.StatusOK)
	}
	var response TokenResponse
	if err := json.NewDecoder(recorder.Body).Decode(&response); err != nil {
		t.Fatalf("json.NewDecoder(recorder.Body).Decode() error = %v, want nil", err)
	}
	if response.AccessToken != token {
		t.Errorf("response.AccessToken = %v, want %v", response.AccessToken, token)
	}
	if response.TokenType != "Bearer" {
		t.Errorf("response.TokenType = %q, want %q", response.TokenType, "Bearer")
	}
	if response.ExpiresIn != 900 {
		t.Errorf("response.ExpiresIn = %v, want %v", response.ExpiresIn, 900)
	}
}

func TestTokenHandlerRejectsExpiredToken(t *testing.T) {
	now := time.Date(2026, 8, 31, 16, 0, 0, 0, time.UTC)
	payload := base64.RawURLEncoding.EncodeToString([]byte(fmt.Sprintf(`{"exp":%d}`, now.Add(-time.Second).Unix())))
	request := httptest.NewRequest(http.MethodGet, "/", nil)
	request.Header.Set("X-Id-Token", "header."+payload+".signature")
	recorder := httptest.NewRecorder()

	newTokenHandler(func() time.Time { return now }).ServeHTTP(recorder, request)

	if recorder.Code != http.StatusUnauthorized {
		t.Errorf("recorder.Code = %v, want %v", recorder.Code, http.StatusUnauthorized)
	}
}

func TestJWKSHandlerReturnsBadGatewayWhenFetchFails(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		http.Error(w, "unavailable", http.StatusServiceUnavailable)
	}))
	defer upstream.Close()

	tests := []struct {
		name  string
		proxy *JWKSProxy
	}{
		{name: "upstream error", proxy: &JWKSProxy{client: upstream.Client(), token: "token", url: upstream.URL}},
		{name: "missing service account token", proxy: &JWKSProxy{client: upstream.Client(), url: upstream.URL}},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			recorder := httptest.NewRecorder()

			newJWKSHandler(test.proxy).ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/jwks", nil))

			if recorder.Code != http.StatusBadGateway {
				t.Errorf("recorder.Code = %v, want %v", recorder.Code, http.StatusBadGateway)
			}
		})
	}
}

func TestJWKSHandlerReturnsUpstreamKeys(t *testing.T) {
	upstream := httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, r *http.Request) {
		if r.Header.Get("Authorization") != "Bearer token" {
			http.Error(w, "unauthorized", http.StatusUnauthorized)
			return
		}
		_, _ = w.Write([]byte(`{"keys":[]}`))
	}))
	defer upstream.Close()
	recorder := httptest.NewRecorder()

	newJWKSHandler(
		&JWKSProxy{client: upstream.Client(), token: "token", url: upstream.URL},
	).ServeHTTP(recorder, httptest.NewRequest(http.MethodGet, "/jwks", nil))

	if recorder.Code != http.StatusOK || recorder.Body.String() != `{"keys":[]}` {
		t.Errorf("response = %v %q, want %v %q", recorder.Code, recorder.Body.String(), http.StatusOK, `{"keys":[]}`)
	}
}
