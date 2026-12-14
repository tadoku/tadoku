package http

import (
	"context"
	"errors"
	"math"
	stdhttp "net/http"
	"strconv"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	v1 "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/v1"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

var v1Scopes = map[string]string{
	"MeGet": "profile:read",
}

type v1Server struct {
	*server
}

var _ v1.StrictServerInterface = v1Server{}

// admitV1 runs before every /api/v1 operation; see api.AdmitAccessToken. v1Scopes names the scope each operation
// needs, as its security requirement in spec/v1 does; an operation missing there needs the empty scope, which no token
// has, so every token gets 403 for it.
func (s v1Server) admitV1(next v1.StrictHandlerFunc, operation string) v1.StrictHandlerFunc {
	scope := v1Scopes[operation]
	return func(ctx context.Context, w stdhttp.ResponseWriter, r *stdhttp.Request, request any) (any, error) {
		if err := s.application.AdmitAccessToken(ctx, scope); err != nil {
			return nil, err
		}
		return next(ctx, w, r, request)
	}
}

func (s v1Server) MeGet(ctx context.Context, _ v1.MeGetRequestObject) (v1.MeGetResponseObject, error) {
	id, displayName, err := s.application.Me(ctx)
	if err != nil {
		s.logOperationError(ctx, "get v1 me", err)
		return nil, err
	}
	return v1.MeGet200JSONResponse{Id: id, DisplayName: displayName}, nil
}

// writeV1Error answers with the v1 contract's error codes. A 401 carries no body.
func writeV1Error(w stdhttp.ResponseWriter, request *stdhttp.Request, err error) {
	status := errorStatus(request.Context(), err)
	switch {
	case status == stdhttp.StatusUnauthorized:
		w.Header().Set("WWW-Authenticate", "Bearer")
		w.WriteHeader(status)
	case errors.Is(err, api.ErrInsufficientScope):
		w.Header().Set("WWW-Authenticate", `Bearer error="insufficient_scope"`)
		writeJSON(w, status, v1.Error{Error: "insufficient_scope"})
	case status == stdhttp.StatusTooManyRequests:
		if wait, ok := errx.RetryAfter(err); ok {
			w.Header().Set("Retry-After", strconv.Itoa(max(int(math.Ceil(wait.Seconds())), 1)))
		}
		writeJSON(w, status, v1.Error{Error: "rate_limited"})
	case errx.KindOf(err) == errx.InvalidInput:
		writeJSON(w, status, v1.Error{Error: "invalid_request"})
	case status == stdhttp.StatusNotFound:
		writeJSON(w, status, v1.Error{Error: "not_found"})
	case status == stdhttp.StatusForbidden:
		writeJSON(w, status, v1.Error{Error: "forbidden"})
	default:
		writeJSON(w, status, v1.Error{Error: "server_error"})
	}
}
