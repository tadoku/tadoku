package http

import (
	"bytes"
	"encoding/json"
	stdhttp "net/http"
	"slices"
	"strings"
	"unicode/utf8"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

// withStorableText answers 400 to a request whose path, query or JSON body holds text PostgreSQL cannot store: a NUL
// character or invalid UTF-8. It runs after authentication and a route's own admission, before any parameter or body
// is decoded, so features never check for such text. Text encoded inside a value or sent in a header is not covered,
// and the OAuth protocol routes do not use it: they take form bodies and refuse every query parameter themselves.
func withStorableText(
	writeError func(stdhttp.ResponseWriter, *stdhttp.Request, error),
	next stdhttp.HandlerFunc,
) stdhttp.HandlerFunc {
	return func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
		if !storableRequest(r) {
			writeError(w, r, errx.NewInvalidInputError("request text must be valid UTF-8 without a NUL character"))
			return
		}
		next(w, r)
	}
}

// storableRequest passes a body it cannot read, which the decoder refuses.
func storableRequest(r *stdhttp.Request) bool {
	if unstorableText(r.URL.Path) {
		return false
	}
	for name, values := range r.URL.Query() {
		if unstorableText(name) || slices.ContainsFunc(values, unstorableText) {
			return false
		}
	}

	body, err := peekRequestBody(r)
	return err != nil || storableJSON(body)
}

func unstorableText(text string) bool {
	return !utf8.ValidString(text) || strings.IndexByte(text, 0) >= 0
}

// storableJSON checks the raw bytes for invalid UTF-8, which the JSON decoder would silently replace. Malformed JSON
// passes: the decoder refuses it.
func storableJSON(body []byte) bool {
	if !utf8.Valid(body) {
		return false
	}
	if !bytes.Contains(body, []byte(`\u0000`)) {
		return true
	}

	decoder := json.NewDecoder(bytes.NewReader(body))
	for {
		token, err := decoder.Token()
		if err != nil {
			return true
		}
		if text, ok := token.(string); ok && strings.IndexByte(text, 0) >= 0 {
			return false
		}
	}
}
