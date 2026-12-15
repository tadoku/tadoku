package http

import (
	"bytes"
	"io"
	stdhttp "net/http"
	"strings"
)

const (
	maxRequestBodyBytes         = 64 << 10
	maxDocumentRequestBodyBytes = 1 << 20
)

func withRequestBodyLimit(next stdhttp.Handler) stdhttp.Handler {
	return stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
		r.Body = &wholeBody{ReadCloser: stdhttp.MaxBytesReader(w, r.Body, requestBodyLimit(r.Pattern))}

		next.ServeHTTP(w, r)
	})
}

type wholeBody struct {
	io.ReadCloser
	unread *bytes.Reader
	err    error
}

func (b *wholeBody) Read(p []byte) (int, error) {
	if b.unread == nil {
		var body []byte
		body, b.err = io.ReadAll(b.ReadCloser)
		b.unread = bytes.NewReader(body)
	}
	if b.err != nil {
		return 0, b.err
	}

	return b.unread.Read(p)
}

// peekRequestBody returns the whole body and leaves it unread. After an error, such as an oversized body, the next
// reader gets the same error.
func peekRequestBody(r *stdhttp.Request) ([]byte, error) {
	body, err := io.ReadAll(r.Body)
	if err != nil {
		return nil, err
	}

	r.Body = io.NopCloser(bytes.NewReader(body))
	return body, nil
}

func requestBodyLimit(pattern string) int64 {
	_, path, _ := strings.Cut(pattern, " ")

	if strings.HasPrefix(path, "/content/pages/") || strings.HasPrefix(path, "/content/posts/") {
		return maxDocumentRequestBodyBytes
	}

	return maxRequestBodyBytes
}
