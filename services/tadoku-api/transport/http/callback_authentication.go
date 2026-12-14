package http

import (
	"crypto/sha256"
	"crypto/subtle"
	"fmt"
	stdhttp "net/http"
	"strings"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/callbackauth"
)

// NewCallbackAuthentication admits Oathkeeper's callbacks. The credential travels in X-Callback-Authorization when
// present, because the bearer_token authenticator forwards the caller's own Authorization header, and otherwise in
// Authorization.
func NewCallbackAuthentication(expectedToken string) (func(stdhttp.Handler) stdhttp.Handler, error) {
	if expectedToken == "" {
		return nil, fmt.Errorf("callback authentication token is required")
	}
	expectedHash := sha256.Sum256([]byte(expectedToken))

	return func(next stdhttp.Handler) stdhttp.Handler {
		return stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
			credential := r.Header.Get("X-Callback-Authorization")
			if credential == "" {
				credential = r.Header.Get("Authorization")
			}
			scheme, token, found := strings.Cut(credential, " ")
			providedHash := sha256.Sum256([]byte(token))
			if !found || !strings.EqualFold(scheme, "Bearer") || token == "" ||
				subtle.ConstantTimeCompare(providedHash[:], expectedHash[:]) != 1 {
				w.WriteHeader(stdhttp.StatusUnauthorized)
				return
			}

			next.ServeHTTP(w, r.WithContext(callbackauth.WithAuthentication(r.Context())))
		})
	}, nil
}
