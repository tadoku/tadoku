package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/kelseyhightower/envconfig"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/app/permissionmodel"
	"github.com/tadoku/tadoku/services/tadoku-api/app/worker"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contestevents"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/email"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/discord"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/observability"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

type config struct {
	Email emailConfig
	// DiscordWebhookURL receives new-app notices; without it they complete unposted.
	DiscordWebhookURL      postgresconfig.Secret `envconfig:"discord_webhook_url"`
	Branch                 string                `envconfig:"branch"`
	Component              string                `envconfig:"component"`
	scopes                 []jobqueue.Scope
	Concurrency            int                   `envconfig:"concurrency" default:"4"`
	Port                   int                   `default:"8000"`
	MetricsPort            int                   `envconfig:"metrics_port" default:"9090"`
	Postgres               postgresconfig.Config `ignored:"true"`
	PostgresMaxConnections int32                 `envconfig:"postgres_max_connections" default:"4"`
	DialTimeout            time.Duration         `envconfig:"dial_timeout" default:"3s"`
	ShutdownTimeout        time.Duration         `envconfig:"shutdown_timeout" default:"15s"`
}

func loadConfig() (config, error) {
	cfg := config{Component: jobqueue.WorkerComponent}
	if err := envconfig.Process("WORKER", &cfg); err != nil {
		return config{}, fmt.Errorf("load worker config: %w", err)
	}

	deployment, err := tenant.ParseDeployment(cfg.Branch)
	if err != nil {
		return config{}, fmt.Errorf("validate worker config: WORKER_BRANCH: %w", err)
	}
	base, err := jobqueue.AllTenantsExcept(cfg.Component)
	if err != nil {
		return config{}, fmt.Errorf("validate worker config: WORKER_COMPONENT: %w", err)
	}
	for _, key := range deployment.Keys() {
		scope, err := jobqueue.OnlyTenant(key)
		if err != nil {
			return config{}, fmt.Errorf("validate worker config: WORKER_BRANCH: %w", err)
		}
		cfg.scopes = append(cfg.scopes, scope)
	}
	if len(cfg.scopes) == 0 {
		cfg.scopes = []jobqueue.Scope{base}
	}

	if err := cfg.validate(); err != nil {
		return config{}, fmt.Errorf("validate worker config: %w", err)
	}

	cfg.Postgres, err = postgresconfig.Load("WORKER_POSTGRES", "WORKER_POSTGRES_URL")
	if err != nil {
		return config{}, err
	}

	return cfg, nil
}

func (cfg config) validate() error {
	return errors.Join(
		positive("Concurrency", cfg.Concurrency),
		between("Port", cfg.Port, 1, 65535),
		between("MetricsPort", cfg.MetricsPort, 1, 65535),
		portsMustDiffer(cfg.Port, cfg.MetricsPort),
		between("PostgresMaxConnections", cfg.PostgresMaxConnections, 1, 32),
		positive("DialTimeout", cfg.DialTimeout),
		positive("ShutdownTimeout", cfg.ShutdownTimeout),
	)
}

func between[T int | int32](name string, value, low, high T) error {
	if value < low || value > high {
		return fmt.Errorf("%s must be between %d and %d, got %d", name, low, high, value)
	}
	return nil
}

func portsMustDiffer(port, metricsPort int) error {
	if port == metricsPort {
		return fmt.Errorf("Port and MetricsPort must differ, got %d", port)
	}
	return nil
}

func positive[T int | time.Duration](name string, value T) error {
	if value <= 0 {
		return fmt.Errorf("%s must be positive, got %v", name, value)
	}
	return nil
}

func run(ctx context.Context, cfg config, logger *slog.Logger) error {
	sender, err := cfg.Email.sender()
	if err != nil {
		return fmt.Errorf("configure worker email: %w", err)
	}
	renderer, err := cfg.Email.renderer()
	if err != nil {
		return fmt.Errorf("configure worker email renderer: %w", err)
	}
	var webhook *discord.Webhook
	if cfg.DiscordWebhookURL != (postgresconfig.Secret{}) {
		if webhook, err = discord.New(cfg.DiscordWebhookURL); err != nil {
			return fmt.Errorf("configure WORKER_DISCORD_WEBHOOK_URL: %w", err)
		}
	}
	startupCtx, cancelStartup := context.WithTimeout(ctx, cfg.DialTimeout)
	pool, err := postgres.Open(
		startupCtx,
		cfg.Postgres.WithApplicationName("tadoku-worker").URL(),
		cfg.PostgresMaxConnections,
	)
	cancelStartup()
	if err != nil {
		return fmt.Errorf("open worker postgres: %s", cfg.Postgres.Redact(err))
	}
	defer pool.Close()

	registry := prometheus.NewRegistry()
	registry.MustRegister(
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
		postgres.NewPoolCollector(pool),
	)

	model, err := permissionmodel.New()
	if err != nil {
		return fmt.Errorf("build permission model: %w", err)
	}
	deps := worker.Dependencies{
		DB:               pool,
		JobQueue:         jobqueue.NewService(jobqueue.NewRepository(pool)),
		Email:            email.NewService(email.NewRepository(pool), sender, renderer),
		IdentityExpiry:   identity.NewExpiry(identity.NewRepository(pool)),
		OAuth:            oauth.NewService(oauth.NewRepository(pool), nil),
		IdentityDeletion: identity.NewDeletion(identity.NewRepository(pool)),
		Profile:          profile.NewService(profile.NewRepository(pool), identity.NewReader(pool)),
		Logs:             logs.NewService(logs.NewLogsRepository(pool)),
		Contests:         contests.NewService(contests.NewContestsRepository(pool)),
		Relationships:    permissions.NewRelationships(authz.NewRepository(pool), model),
		Audit:            audit.NewService(audit.NewRepository(pool)),
		ContestEvents:    contestevents.NewService(contestevents.NewRepository(pool)),
	}
	var applications workerGroup
	for i, scope := range cfg.scopes {
		var registerer prometheus.Registerer = registry
		if len(cfg.scopes) > 1 {
			registerer = prometheus.WrapRegistererWith(prometheus.Labels{"gate_slot": fmt.Sprint(i + 1)}, registry)
		}
		application, err := worker.NewApplication(deps, worker.Config{
			Scope:           scope,
			Concurrency:     cfg.Concurrency,
			ShutdownTimeout: cfg.ShutdownTimeout,
			Logger:          logger,
			Metrics:         worker.NewMetrics(registerer),
			Discord:         webhook,
		},
		)
		if err != nil {
			return fmt.Errorf("construct worker application: %w", err)
		}

		applications = append(applications, application)
	}
	privateMux := http.NewServeMux()
	privateMux.HandleFunc("GET /livez", func(w http.ResponseWriter, _ *http.Request) { w.WriteHeader(http.StatusOK) })
	privateMux.HandleFunc("GET /readyz", func(w http.ResponseWriter, request *http.Request) {
		if !applications.ready() || pool.Ping(request.Context()) != nil {
			w.WriteHeader(http.StatusServiceUnavailable)
			return
		}
		w.WriteHeader(http.StatusOK)
	})
	privateServer := &http.Server{
		Handler:           privateMux,
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       30 * time.Second,
	}
	metricsServer := &http.Server{
		Handler:           promhttp.HandlerFor(registry, promhttp.HandlerOpts{}),
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      30 * time.Second,
		IdleTimeout:       30 * time.Second,
	}

	privateListener, err := net.Listen("tcp", fmt.Sprintf("0.0.0.0:%d", cfg.Port))
	if err != nil {
		return fmt.Errorf("listen for worker health: %w", err)
	}
	defer privateListener.Close()
	metricsListener, err := net.Listen("tcp", fmt.Sprintf("0.0.0.0:%d", cfg.MetricsPort))
	if err != nil {
		return fmt.Errorf("listen for worker metrics: %w", err)
	}
	defer metricsListener.Close()

	workCtx, cancelWork := context.WithCancel(ctx)
	workerDone := make(chan error, 1)
	go func() { workerDone <- applications.run(workCtx) }()

	serverErrors := make(chan error, 2)
	go func() {
		if err := privateServer.Serve(privateListener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serverErrors <- fmt.Errorf("worker health server: %w", err)
		}
	}()
	go func() {
		if err := metricsServer.Serve(metricsListener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			serverErrors <- fmt.Errorf("worker metrics server: %w", err)
		}
	}()

	logger.Info("tadoku-worker started", "address", privateListener.Addr(), "postgres_max_connections", cfg.PostgresMaxConnections)

	runErr := awaitWorker(ctx, workerDone, serverErrors, cancelWork)

	shutdownCtx, stop := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
	defer stop()
	return errors.Join(runErr, privateServer.Shutdown(shutdownCtx), metricsServer.Shutdown(shutdownCtx))
}

// workerGroup keeps one tenant per gate queue context for claims, retention and credential expiry.
type workerGroup []*worker.Application

func (group workerGroup) ready() bool {
	for _, app := range group {
		if !app.Ready() {
			return false
		}
	}
	return len(group) > 0
}

// If any slot stops, stop its peers and join them before closing the pool.
func (group workerGroup) run(ctx context.Context) error {
	if len(group) == 0 {
		return errors.New("worker has no scopes")
	}
	if len(group) == 1 {
		return group[0].Run(ctx)
	}
	ctx, cancel := context.WithCancel(ctx)
	defer cancel()
	done := make(chan error, len(group))
	for _, app := range group {
		go func() { done <- app.Run(ctx) }()
	}
	err := <-done
	cancel()
	for range len(group) - 1 {
		err = errors.Join(err, <-done)
	}
	return err
}

// awaitWorker waits for a signal, server failure, or worker exit, then cancels work and joins
// the worker result. workerDone is received exactly once: a nil result must not be treated as
// "not yet received", or a successful early exit hangs on a second receive.
func awaitWorker(
	ctx context.Context,
	workerDone <-chan error,
	serverErrors <-chan error,
	cancelWork context.CancelFunc,
) error {
	var runErr, workerErr error
	receivedWorker := false
	select {
	case <-ctx.Done():
	case runErr = <-serverErrors:
	case workerErr = <-workerDone:
		receivedWorker = true
	}

	cancelWork()
	if !receivedWorker {
		workerErr = <-workerDone
	}
	return errors.Join(runErr, workerErr)
}

func main() {
	logger := slog.New(observability.NewTenantHandler(slog.NewJSONHandler(os.Stdout, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()
	if len(os.Args) > 1 {
		if err := command(ctx, os.Args[1:], os.Stdout, logger); err != nil {
			logger.Error("tadoku-worker command failed", "error", err)
			os.Exit(1)
		}
		return
	}
	cfg, err := loadConfig()
	if err == nil {
		err = run(ctx, cfg, logger)
	}
	if err != nil {
		logger.Error("tadoku-worker failed", "error", err)
		os.Exit(1)
	}
}
