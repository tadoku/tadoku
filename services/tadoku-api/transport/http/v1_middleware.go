package http

import (
	"errors"
	"math"
	stdhttp "net/http"
	"strconv"

	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	v1 "github.com/tadoku/tadoku/services/tadoku-api/generated/openapi/v1"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

var v1Scopes = map[string][]string{
	"DELETE /v1/logs/{log_id}":                    {"logs:write"},
	"GET /v1/contest-registrations":               {"logs:read", "logs:write"},
	"GET /v1/logs":                                {"logs:read"},
	"GET /v1/logs/export":                         {"logs:read"},
	"GET /v1/logs/options":                        {},
	"GET /v1/logs/{log_id}":                       {"logs:read"},
	"GET /v1/me":                                  {"profile:read"},
	"POST /v1/logs":                               {"logs:write"},
	"POST /v1/logs/score-preview":                 {"logs:write"},
	"PUT /v1/logs/{log_id}":                       {"logs:write"},
	"PUT /v1/logs/{log_id}/contest-registrations": {"logs:write"},
}

var v1LogWrites = map[string]bool{
	"DELETE /v1/logs/{log_id}":                    true,
	"POST /v1/logs":                               true,
	"PUT /v1/logs/{log_id}":                       true,
	"PUT /v1/logs/{log_id}/contest-registrations": true,
}

type v1Server struct {
	*server
}

var _ v1.StrictServerInterface = v1Server{}

// admitV1 runs before every /api/v1 route; see api.AdmitAccessToken. v1Scopes holds each route's security requirement
// in spec/v1: a token needs one of the listed scopes, and an empty list admits any token. Every token gets 403 for a
// route missing from v1Scopes. A route in v1LogWrites changes a log and also spends one of its user's log writes.
func (s v1Server) admitV1(pattern string, next stdhttp.HandlerFunc) stdhttp.HandlerFunc {
	anyOf, listed := v1Scopes[pattern]
	logWrite := listed && v1LogWrites[pattern]
	return func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
		err := s.application.AdmitAccessToken(r.Context(), anyOf, logWrite)
		if err == nil && !listed {
			err = api.ErrInsufficientScope
		}
		if err != nil {
			s.logOperationError(r.Context(), "admit v1 request", err)
			writeV1Error(w, r, err)
			return
		}
		next(w, r)
	}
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
	case errors.Is(err, api.ErrAppSuspended):
		writeJSON(w, status, v1.Error{Error: "app_suspended"})
	case status == stdhttp.StatusTooManyRequests:
		if wait, ok := errx.RetryAfter(err); ok {
			w.Header().Set("Retry-After", strconv.Itoa(max(int(math.Ceil(wait.Seconds())), 1)))
		}
		writeJSON(w, status, v1.Error{Error: "rate_limited"})
	case errx.KindOf(err) == errx.InvalidInput:
		writeJSON(w, status, v1.Error{Error: "invalid_request"})
	case errors.Is(err, api.ErrAccountDeletionInProgress):
		writeJSON(w, status, v1.Error{Error: "account_deletion_in_progress"})
	case status == stdhttp.StatusConflict:
		writeJSON(w, status, v1.Error{Error: "conflict"})
	case status == stdhttp.StatusNotFound:
		writeJSON(w, status, v1.Error{Error: "not_found"})
	case status == stdhttp.StatusForbidden:
		writeJSON(w, status, v1.Error{Error: "forbidden"})
	default:
		writeJSON(w, status, v1.Error{Error: "server_error"})
	}
}
