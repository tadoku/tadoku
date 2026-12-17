package worker

import (
	"context"
	"fmt"
	"strings"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
)

// announceOAuthApp posts a new app to Discord, and completes without posting when the worker has no webhook or the
// job's tenant is not one oauth.Announced allows: a worker that serves branch tenants never posts their apps. The post
// is safe to repeat: it is an advisory chat line that changes no state and triggers no action, and the admin
// Applications page, not the notice, is where apps are reviewed. Delivery is at least once by design. Discord's webhook
// takes no idempotency key, so a worker crash after Discord accepts the post, or a lost response that makes Post fail,
// repeats the line. A stored "announced" marker would close neither case: it is written as late as the queue's own
// completion, and a lost response never sets it.
func (a *Application) announceOAuthApp(ctx context.Context, job jobs.AnnounceOAuthAppV1) error {
	if !oauth.Announced(ctx) || a.discord == nil {
		return nil
	}
	names, err := a.profile.DisplayNames(ctx, []uuid.UUID{job.OwnerID})
	if err != nil {
		return err
	}
	kind := "app without a secret"
	if job.Server {
		kind = "server app"
	}
	return a.discord.Post(ctx, fmt.Sprintf("New app: %s by %s · %s · %s",
		job.Name, names[job.OwnerID], strings.Join(job.Scopes, ", "), kind))
}
