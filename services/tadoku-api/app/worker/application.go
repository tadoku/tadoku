package worker

import (
	"context"
	"errors"
	"log/slog"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contestevents"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/email"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/discord"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
)

type Dependencies struct {
	DB               *pgxpool.Pool
	JobQueue         *jobqueue.Service
	Email            *email.Service
	IdentityExpiry   *identity.Expiry
	OAuth            *oauth.Service
	IdentityDeletion *identity.Deletion
	Profile          *profile.Service
	Logs             *logs.Service
	Contests         *contests.Service
	Relationships    *permissions.Relationships
	Audit            *audit.Service
	ContestEvents    *contestevents.Service
}

type Config struct {
	Scope           jobqueue.Scope
	Concurrency     int
	ShutdownTimeout time.Duration
	Logger          *slog.Logger
	Metrics         *Metrics
	// Discord receives new-app notices; nil leaves them unposted.
	Discord *discord.Webhook
}

type Application struct {
	runner           *runner
	db               *pgxpool.Pool
	queue            *jobqueue.Service
	email            *email.Service
	identityDeletion *identity.Deletion
	profile          *profile.Service
	logs             *logs.Service
	contests         *contests.Service
	relationships    *permissions.Relationships
	audit            *audit.Service
	contestEvents    *contestevents.Service
	discord          *discord.Webhook
}

func NewApplication(deps Dependencies, config Config) (*Application, error) {
	if err := requireAll(deps); err != nil {
		return nil, err
	}
	if config.Concurrency < 1 || config.ShutdownTimeout <= 0 {
		return nil, errors.New("worker requires positive concurrency and shutdown timeout")
	}

	if config.Scope == (jobqueue.Scope{}) {
		return nil, errors.New("worker requires a queue scope")
	}

	if config.Logger == nil {
		config.Logger = slog.Default()
	}
	if config.Metrics == nil {
		config.Metrics = NewMetrics(prometheus.NewRegistry())
	}

	a := &Application{
		db:               deps.DB,
		queue:            deps.JobQueue,
		email:            deps.Email,
		identityDeletion: deps.IdentityDeletion,
		profile:          deps.Profile,
		logs:             deps.Logs,
		contests:         deps.Contests,
		relationships:    deps.Relationships,
		audit:            deps.Audit,
		contestEvents:    deps.ContestEvents,
		discord:          config.Discord,
	}
	handlers, err := registrations(
		ignoreJob[jobs.InvalidateContestLeaderboardV1],
		ignoreJob[jobs.InvalidateOfficialLeaderboardV1],
		a.sendEmail,
		a.deleteAccount,
		a.deleteAccountV2,
		a.announceOAuthApp,
	)
	if err != nil {
		return nil, err
	}

	a.runner = &runner{
		scope:           config.Scope,
		email:           deps.Email,
		identity:        deps.IdentityExpiry,
		oauth:           deps.OAuth,
		queue:           deps.JobQueue,
		handlers:        handlers,
		logger:          config.Logger,
		metrics:         config.Metrics,
		shutdownTimeout: config.ShutdownTimeout,
		concurrency:     config.Concurrency,
	}
	a.runner.metrics.initialize(handlers)
	return a, nil
}

func requireAll(deps Dependencies) error {
	switch {
	case deps.DB == nil:
		return errors.New("worker requires DB")
	case deps.JobQueue == nil:
		return errors.New("worker requires JobQueue")
	case deps.Email == nil:
		return errors.New("worker requires Email")
	case deps.IdentityExpiry == nil:
		return errors.New("worker requires IdentityExpiry")
	case deps.OAuth == nil:
		return errors.New("worker requires OAuth")
	case deps.IdentityDeletion == nil:
		return errors.New("worker requires IdentityDeletion")
	case deps.Profile == nil:
		return errors.New("worker requires Profile")
	case deps.Logs == nil:
		return errors.New("worker requires Logs")
	case deps.Contests == nil:
		return errors.New("worker requires Contests")
	case deps.Relationships == nil:
		return errors.New("worker requires Relationships")
	case deps.Audit == nil:
		return errors.New("worker requires Audit")
	case deps.ContestEvents == nil:
		return errors.New("worker requires ContestEvents")
	}
	return nil
}

// registrations keeps the leaderboard invalidation types registered so that their leftover, retried and replayed rows
// complete.
func registrations(
	invalidateContest func(context.Context, jobs.InvalidateContestLeaderboardV1) error,
	invalidateOfficial func(context.Context, jobs.InvalidateOfficialLeaderboardV1) error,
	sendEmail func(context.Context, jobs.SendEmailV1) error,
	deleteAccount func(context.Context, jobs.DeleteAccountV1) error,
	deleteAccountV2 func(context.Context, jobs.DeleteAccountV2) error,
	announceOAuthApp func(context.Context, jobs.AnnounceOAuthAppV1) error,
) (*registry, error) {
	leaderboardPolicy := policy{
		Concurrency: 2,
		Timeout:     20 * time.Second,
		MaxAttempts: 5,
	}
	deletionPolicy := policy{Concurrency: 1, Timeout: 60 * time.Second, MaxAttempts: 5}
	return newRegistry(
		handle(invalidateContest, leaderboardPolicy),
		handle(invalidateOfficial, leaderboardPolicy),
		handle(sendEmail, policy{Concurrency: 2, Timeout: 20 * time.Second, MaxAttempts: 5}),
		handle(deleteAccount, deletionPolicy),
		handle(deleteAccountV2, deletionPolicy),
		handle(announceOAuthApp, policy{Concurrency: 1, Timeout: 10 * time.Second, MaxAttempts: 5}),
	)
}

func (a *Application) Ready() bool { return a.runner.ready.Load() }

func (a *Application) Run(ctx context.Context) error {
	return a.runner.run(ctx)
}

func Replay(
	ctx context.Context,
	db *pgxpool.Pool,
	queue *jobqueue.Service,
	id int64,
	actor, reason string,
) (int64, error) {
	supported, err := RegisteredTypes()
	if err != nil {
		return 0, err
	}

	var replayID int64
	err = postgres.RunInTransaction(ctx, db, func(ctx postgres.TxContext) error {
		replayID, err = queue.Replay(ctx, id, actor, reason, supported)
		return err
	})
	return replayID, err
}

// RegisteredTypes lists the job types this worker claims and replays; every other type counts as unsupported.
func RegisteredTypes() ([]jobs.Type, error) {
	handlers, err := registrations(
		ignoreJob[jobs.InvalidateContestLeaderboardV1],
		ignoreJob[jobs.InvalidateOfficialLeaderboardV1],
		ignoreJob[jobs.SendEmailV1],
		ignoreJob[jobs.DeleteAccountV1],
		ignoreJob[jobs.DeleteAccountV2],
		ignoreJob[jobs.AnnounceOAuthAppV1],
	)
	if err != nil {
		return nil, err
	}
	return handlers.types(), nil
}

func ignoreJob[J jobs.Job](context.Context, J) error { return nil }

func (a *Application) sendEmail(ctx context.Context, job jobs.SendEmailV1) error {
	final, _ := ctx.Value(finalAttemptKey{}).(bool)
	return a.email.SendAttempt(ctx, job.EmailID, final)
}
