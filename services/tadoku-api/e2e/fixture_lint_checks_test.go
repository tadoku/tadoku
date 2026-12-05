package e2e_test

import (
	"crypto/rand"
	"crypto/rsa"
	"encoding/base64"
	"encoding/json"
	"math/big"
	"net/http"
	"os"
	"path/filepath"
	"strconv"
	"testing"

	"github.com/golang-jwt/jwt/v4"
)

func TestCheckRequestBody(t *testing.T) {
	request := func(contentType, body string) []byte {
		return []byte("POST /items HTTP/1.1\nHost: api.test\nContent-Type: " + contentType +
			"\nContent-Length: " + strconv.Itoa(len(body)) + "\n\n" + body)
	}
	tests := []struct {
		name    string
		raw     []byte
		want    int
		wantErr bool
	}{
		{name: "no body", raw: []byte("GET /items HTTP/1.1\nHost: api.test\n\n"), want: http.StatusOK},
		{name: "json", raw: request("application/json", `{"a":1}`), want: http.StatusCreated},
		{name: "json with charset", raw: request("application/json; charset=utf-8", `{"a":1}`), want: http.StatusOK},
		{
			name:    "trailing data after a JSON value",
			raw:     request("application/json", `{"a":1}{}`),
			want:    http.StatusOK,
			wantErr: true,
		},
		{name: "whitespace body", raw: request("application/json", "  "), want: http.StatusOK, wantErr: true},
		{name: "refused plain text", raw: request("text/plain", `{"a":1}`), want: http.StatusBadRequest},
		{name: "refused malformed json", raw: request("application/json", `{"a":`), want: http.StatusBadRequest},
		{name: "accepted plain text", raw: request("text/plain", `{"a":1}`), want: http.StatusOK, wantErr: true},
		{
			name:    "accepted form",
			raw:     request("application/x-www-form-urlencoded", "a=1"),
			want:    http.StatusNoContent,
			wantErr: true,
		},
		{
			name:    "accepted malformed json",
			raw:     request("application/json", `{"a":`),
			want:    http.StatusOK,
			wantErr: true,
		},
		{
			name:    "server error with plain text",
			raw:     request("text/plain", "a"),
			want:    http.StatusInternalServerError,
			wantErr: true,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := checkRequestBody(test.raw, test.want)
			if (err != nil) != test.wantErr {
				t.Fatalf("error=%v, want error %v", err, test.wantErr)
			}
		})
	}
}

func TestCheckReplays(t *testing.T) {
	tests := []struct {
		name    string
		method  string
		others  cast
		wantErr bool
	}{
		{name: "read replay succeeds", method: http.MethodGet, others: cast{user2: http.StatusOK}},
		{
			name:   "write replay refused",
			method: http.MethodPost,
			others: cast{guest: http.StatusUnauthorized, banned: http.StatusForbidden},
		},
		{
			name:    "write replay succeeds",
			method:  http.MethodPost,
			others:  cast{user2: http.StatusCreated},
			wantErr: true,
		},
		{
			name:    "delete replay succeeds",
			method:  http.MethodDelete,
			others:  cast{admin: http.StatusNoContent},
			wantErr: true,
		},
		{name: "patch replay succeeds", method: http.MethodPatch, others: cast{user: http.StatusOK}, wantErr: true},
		{name: "put replay succeeds", method: http.MethodPut, others: cast{user: http.StatusOK}, wantErr: true},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := checkReplays(test.method, test.others)
			if (err != nil) != test.wantErr {
				t.Fatalf("error=%v, want error %v", err, test.wantErr)
			}
		})
	}
}

func writeFixtures(t *testing.T, root string, files map[string]string) {
	t.Helper()
	for name, contents := range files {
		path := filepath.Join(root, filepath.FromSlash(name))
		if err := os.MkdirAll(filepath.Dir(path), 0o755); err != nil {
			t.Fatal(err)
		}
		if err := os.WriteFile(path, []byte(contents), 0o644); err != nil {
			t.Fatal(err)
		}
	}
}

// lintSigner signs throwaway fixture tokens for the lint's own tests with one key published under several kids.
type lintSigner struct {
	key *rsa.PrivateKey
}

func newLintSigner(t *testing.T) lintSigner {
	t.Helper()
	key, err := rsa.GenerateKey(rand.Reader, 2048)
	if err != nil {
		t.Fatal(err)
	}
	return lintSigner{key: key}
}

func (s lintSigner) sign(t *testing.T, kid string, claims jwt.MapClaims) string {
	t.Helper()
	token := jwt.NewWithClaims(jwt.SigningMethodRS256, claims)
	token.Header["kid"] = kid
	signed, err := token.SignedString(s.key)
	if err != nil {
		t.Fatal(err)
	}
	return signed
}

func (s lintSigner) jwks(t *testing.T) string {
	t.Helper()
	var keys []map[string]string
	for _, kid := range []string{"kid-a", "kid-b"} {
		keys = append(keys, map[string]string{
			"kty": "RSA",
			"n":   base64.RawURLEncoding.EncodeToString(s.key.N.Bytes()),
			"e":   base64.RawURLEncoding.EncodeToString(big.NewInt(int64(s.key.E)).Bytes()),
			"kid": kid,
			"use": "sig",
			"alg": "RS256",
		})
	}
	encoded, err := json.Marshal(map[string]any{"keys": keys})
	if err != nil {
		t.Fatal(err)
	}
	return string(encoded)
}

func TestCheckPrimarySeed(t *testing.T) {
	tests := []struct {
		name    string
		seed    string
		wantErr bool
	}{
		{name: "production rows", seed: "insert into logs (id) values ('a');\nselect 'tadoku/prod';\n"},
		{name: "plain text with a slash", seed: "insert into pages (slug) values ('guides/start');\n"},
		{
			name:    "test tenant literal",
			seed:    "update logs set amount = 1 where tenant = 'e2e/alpha-0000000a';\n",
			wantErr: true,
		},
	}
	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			err := checkPrimarySeed([]byte(test.seed))
			if (err != nil) != test.wantErr {
				t.Fatalf("error=%v, want error %v", err, test.wantErr)
			}
		})
	}
}
