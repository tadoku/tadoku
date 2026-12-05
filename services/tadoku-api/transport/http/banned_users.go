package http

import (
	"context"
	"log/slog"
	stdhttp "net/http"

	"github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
)

const authzRoleGetPattern = "GET /authz/current-user/role"

func RejectBannedUsers(
	admit func(context.Context) permissions.Admission,
	logger *slog.Logger,
) func(stdhttp.Handler) stdhttp.Handler {
	return func(next stdhttp.Handler) stdhttp.Handler {
		return stdhttp.HandlerFunc(func(w stdhttp.ResponseWriter, r *stdhttp.Request) {
			switch admission := admit(r.Context()).(type) {
			case permissions.Admitted:
				r = r.WithContext(permissions.WithBanState(r.Context(), permissions.NotBanned()))
			case permissions.AdmittedBanUnknown:
				userID, _ := identity.ActorID(r.Context())
				logger.ErrorContext(r.Context(), "banned-user check unavailable; actor checks will be unavailable",
					"subject", userID, "error", admission.Err,
				)
				ctx := permissions.WithBanState(r.Context(), permissions.BanUnknown(admission.Err))
				r = r.WithContext(ctx)
			case permissions.Banned:
				if r.Pattern != authzRoleGetPattern {
					w.WriteHeader(stdhttp.StatusForbidden)
					return
				}
				ctx := permissions.WithBanState(r.Context(), permissions.ConfirmedBan())
				r = r.WithContext(ctx)
			case permissions.Unavailable:
				logger.ErrorContext(r.Context(), "tenant admission unavailable", "error", admission.Err)
				w.WriteHeader(stdhttp.StatusServiceUnavailable)
				return
			default:
				w.WriteHeader(stdhttp.StatusServiceUnavailable)
				return
			}

			next.ServeHTTP(w, r)
		})
	}
}
