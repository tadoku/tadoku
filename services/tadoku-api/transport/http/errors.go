package http

import (
	"context"
	"errors"
	"math"
	stdhttp "net/http"
	"strconv"
	"strings"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/generated/openapi"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func parseUUID(value string) (uuid.UUID, error) {
	id, err := uuid.Parse(value)
	if err != nil {
		return uuid.Nil, errx.NewInvalidInputError("invalid UUID")
	}
	return id, nil
}

func (s *server) logOperationError(ctx context.Context, operation string, err error) {
	if errorStatus(ctx, err) >= stdhttp.StatusInternalServerError {
		s.logger.ErrorContext(ctx, operation+" failed", "error", err)
		return
	}
	s.logger.DebugContext(ctx, operation+" rejected", "error", err)
}

func writeResponseError(w stdhttp.ResponseWriter, request *stdhttp.Request, err error) {
	var identityError *api.IdentityError
	code, item, coded := errx.Code(err)
	switch {
	case coded && strings.HasPrefix(request.URL.Path, "/identity/oauth/"):
		response := openapi.IdentityOAuthErrorResponse{
			Code:    (*openapi.IdentityOAuthErrorResponseCode)(&code),
			Message: err.Error(),
		}
		if item > 0 {
			response.Line = &item
		}
		if wait, ok := errx.RetryAfter(err); ok {
			w.Header().Set("Retry-After", strconv.Itoa(max(int(math.Ceil(wait.Seconds())), 1)))
		}
		writeJSON(w, errorStatus(request.Context(), err), response)
	case coded && (strings.HasPrefix(request.URL.Path, "/identity/") ||
		strings.HasPrefix(request.URL.Path, "/immersion/languages") ||
		request.URL.Path == "/immersion/contests"):
		writeJSON(w, errorStatus(request.Context(), err), map[string]string{
			"code":    code,
			"message": err.Error(),
		})
	case errors.As(err, &identityError) && strings.HasPrefix(request.URL.Path, "/identity/"):
		writeJSON(w, errorStatus(request.Context(), err), map[string]string{
			"code":    identityError.Code,
			"message": identityError.Error(),
		})
	case errors.As(err, &identityError):
		writeJSON(w, errorStatus(request.Context(), err), map[string]string{"error": identityError.Code})
	case strings.HasPrefix(request.URL.Path, "/identity/") && errx.KindOf(err) == errx.Unavailable:
		writeJSON(w, errorStatus(request.Context(), err), map[string]string{"message": "identity service unavailable"})
	case strings.HasPrefix(request.URL.Path, "/identity/") &&
		(errx.KindOf(err) == errx.InvalidInput || errx.KindOf(err) == errx.Unauthorized):
		writeJSON(w, errorStatus(request.Context(), err), map[string]string{"message": err.Error()})
	case errors.Is(err, api.ErrAccountDeletionInProgress):
		writeJSON(w, stdhttp.StatusConflict, openapi.ImmersionAccountDeletionInProgress{
			Error: openapi.ImmersionErrorResponseErrorAccountDeletionInProgress,
		})
	case errors.Is(err, api.ErrIdempotencyKeyReused):
		writeJSON(w, stdhttp.StatusConflict, openapi.ImmersionLogCreateConflict{
			Error: openapi.ImmersionLogCreateConflictResponseErrorIdempotencyKeyReused,
		})
	case errx.KindOf(err) == errx.Internal:
		writeJSON(w, stdhttp.StatusInternalServerError, map[string]string{"message": "Internal Server Error"})
	default:
		w.WriteHeader(errorStatus(request.Context(), err))
	}
}

func writeRequestError(w stdhttp.ResponseWriter, err error) {
	var tooLarge *stdhttp.MaxBytesError
	if errors.As(err, &tooLarge) {
		w.WriteHeader(stdhttp.StatusRequestEntityTooLarge)
		return
	}

	w.WriteHeader(stdhttp.StatusBadRequest)
}

func errorStatus(ctx context.Context, err error) int {
	switch {
	case errors.Is(err, context.DeadlineExceeded):
		return stdhttp.StatusGatewayTimeout
	case errors.Is(err, context.Canceled) && errors.Is(ctx.Err(), context.Canceled):
		return 499
	}

	switch errx.KindOf(err) {
	case errx.Internal:
		return stdhttp.StatusInternalServerError
	case errx.Throttled:
		return stdhttp.StatusTooManyRequests
	case errx.InvalidInput:
		return stdhttp.StatusBadRequest
	case errx.Unauthorized:
		return stdhttp.StatusUnauthorized
	case errx.Forbidden:
		return stdhttp.StatusForbidden
	case errx.NotFound:
		return stdhttp.StatusNotFound
	case errx.Conflict:
		return stdhttp.StatusConflict
	case errx.Unavailable:
		return stdhttp.StatusServiceUnavailable
	default:
		return stdhttp.StatusInternalServerError
	}
}
