package http

import (
	"context"
	"errors"
	"math"
	stdhttp "net/http"
	"strconv"
	"strings"

	oauthserver "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

var _ oauthserver.StrictServerInterface = oauthProtocolServer{}

// oauthProtocolServer serves the OAuth protocol endpoints at the issuer, which answer in RFC 6749's error format.
type oauthProtocolServer struct {
	*server
}

type oauthTokenInputKey struct{}

type oauthTokenInput struct {
	authorization, address string
	ambiguous              bool
}

// withOAuthTokenInput keeps what the generated form binding drops: the client's Authorization header, which
// Oathkeeper forwards as X-Client-Authorization because its own token replaces Authorization, and whether a
// parameter repeats or arrives in the URL query.
func (s oauthProtocolServer) withOAuthTokenInput(
	next oauthserver.StrictHandlerFunc,
	operationID string,
) oauthserver.StrictHandlerFunc {
	if operationID == "OAuthMetadata" {
		return next
	}
	return func(ctx context.Context, w stdhttp.ResponseWriter, r *stdhttp.Request, request any) (any, error) {
		input := oauthTokenInput{
			authorization: r.Header.Get("X-Client-Authorization"),
			address:       s.clientAddress(r),
			ambiguous:     r.URL.RawQuery != "",
		}
		for _, values := range r.PostForm {
			input.ambiguous = input.ambiguous || len(values) > 1
		}
		return next(context.WithValue(ctx, oauthTokenInputKey{}, input), w, r, request)
	}
}

// writeOAuthProtocolError answers in RFC 6749's format: error carries the OAuth error code and error_description
// the reason, except for a server or dependency failure, whose cause stays in the logs. A hidden endpoint answers 404
// without a body.
func writeOAuthProtocolError(w stdhttp.ResponseWriter, request *stdhttp.Request, err error) {
	status := errorStatus(request.Context(), err)
	code, _, coded := errx.Code(err)
	description := err.Error()
	switch {
	case status == stdhttp.StatusNotFound:
		w.WriteHeader(status)
		return
	case coded:
	case status == stdhttp.StatusBadRequest:
		code = "invalid_request"
	case status == stdhttp.StatusTooManyRequests:
		code = "temporarily_unavailable"
	case status == stdhttp.StatusServiceUnavailable:
		code, description = "temporarily_unavailable", "the server cannot answer the request right now"
	default:
		code, description = "server_error", "the server could not answer the request"
	}
	if wait, ok := errx.RetryAfter(err); ok {
		w.Header().Set("Retry-After", strconv.Itoa(max(int(math.Ceil(wait.Seconds())), 1)))
	}
	scheme, _, _ := strings.Cut(request.Header.Get("X-Client-Authorization"), " ")
	if status == stdhttp.StatusUnauthorized && strings.EqualFold(scheme, "Basic") {
		w.Header().Set("WWW-Authenticate", `Basic realm="tadoku"`)
	}
	writeJSON(w, status, oauthserver.ErrorResponse{Error: code, ErrorDescription: &description})
}

// writeOAuthProtocolRequestError answers a token request the generated binding could not read: 404 while the
// endpoint is hidden from guests, 413 with an empty body for an oversized body once the endpoint is visible, and
// otherwise invalid_request.
func (s oauthProtocolServer) writeOAuthProtocolRequestError(
	w stdhttp.ResponseWriter,
	request *stdhttp.Request,
	err error,
) {
	var tooLarge *stdhttp.MaxBytesError
	if admitErr := s.application.AdmitOAuthProtocol(request.Context()); admitErr != nil {
		err = admitErr
	} else if errors.As(err, &tooLarge) {
		s.logOperationError(request.Context(), "OAuth request", err)
		w.WriteHeader(stdhttp.StatusRequestEntityTooLarge)
		return
	} else {
		err = errx.NewInvalidInputError("the request body is not a valid form")
	}
	s.logOperationError(request.Context(), "OAuth request", err)
	writeOAuthProtocolError(w, request, err)
}

// withNoStore marks every OAuth protocol response, errors included, as not cacheable (RFC 6749 5.1).
func withNoStore(next stdhttp.Handler) stdhttp.Handler {
	return stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
		w.Header().Set("Cache-Control", "no-store")
		next.ServeHTTP(w, r)
	})
}
