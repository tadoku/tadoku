package main

import (
	"context"
	"errors"
	"fmt"
	"log/slog"
	"net"
	"net/http"
	"net/http/pprof"
	"os"
	"os/signal"
	"syscall"
	"time"

	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/kelseyhightower/envconfig"
	"github.com/prometheus/client_golang/prometheus"
	"github.com/prometheus/client_golang/prometheus/collectors"
	"github.com/prometheus/client_golang/prometheus/promhttp"
	"github.com/tadoku/tadoku/services/common/client/s2s"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/app/api"
	"github.com/tadoku/tadoku/services/tadoku-api/app/permissionmodel"
	"github.com/tadoku/tadoku/services/tadoku-api/features/announcements"
	featureaudit "github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	featureauthz "github.com/tadoku/tadoku/services/tadoku-api/features/authz"
	"github.com/tadoku/tadoku/services/tadoku-api/features/authz/tokens"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contestevents"
	"github.com/tadoku/tadoku/services/tadoku-api/features/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/features/email"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/features/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/features/leaderboard"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/features/pages"
	"github.com/tadoku/tadoku/services/tadoku-api/features/posts"
	"github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/features/scoring"
	fliptclient "github.com/tadoku/tadoku/services/tadoku-api/infra/flipt"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/observability"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	valkeyinfra "github.com/tadoku/tadoku/services/tadoku-api/infra/valkey"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	transporthttp "github.com/tadoku/tadoku/services/tadoku-api/transport/http"
	valkeygo "github.com/valkey-io/valkey-go"
)

type application struct {
	ctx          context.Context
	cancel       context.CancelFunc
	server       *http.Server
	listener     net.Listener
	serverErrors chan error

	metricsServer   *http.Server
	metricsListener net.Listener

	shutdownTimeout time.Duration
	transport       *http.Transport
	pool            *pgxpool.Pool
	valkey          valkeygo.Client
	flipt           *fliptclient.Provider
	fliptEvaluation *http.Client
}

const gravatarRequestTimeout = 3 * time.Second

func noRedirect(_ *http.Request, _ []*http.Request) error { return http.ErrUseLastResponse }

func start(ctx context.Context, cfg config, logger *slog.Logger) (*application, error) {
	ctx, cancel := context.WithCancel(ctx)
	started := false
	defer func() {
		if !started {
			cancel()
		}
	}()

	if err := ctx.Err(); err != nil {
		return nil, fmt.Errorf("start application: %w", err)
	}

	logger = logger.With("service", cfg.ServiceName)
	authenticate, err := transporthttp.NewJWTAuthentication(ctx, cfg.JWKS, cfg.DialTimeout, cfg.MaxTokenAge, cfg.JWTIssuer, cfg.deployment, logger)
	if err != nil {
		return nil, err
	}
	if err := ctx.Err(); err != nil {
		return nil, fmt.Errorf("start application: %w", err)
	}

	authenticateCallback, err := transporthttp.NewCallbackAuthentication(cfg.OathkeeperAuthzToken)
	if err != nil {
		return nil, err
	}

	metrics := prometheus.NewRegistry()

	transport := &http.Transport{
		Proxy:                 http.ProxyFromEnvironment,
		DialContext:           (&net.Dialer{Timeout: cfg.DialTimeout, KeepAlive: 30 * time.Second}).DialContext,
		ForceAttemptHTTP2:     true,
		MaxIdleConns:          100,
		MaxIdleConnsPerHost:   25,
		IdleConnTimeout:       cfg.IdleTimeout,
		TLSHandshakeTimeout:   cfg.DialTimeout,
		ResponseHeaderTimeout: cfg.ResponseHeaderTimeout,
		ExpectContinueTimeout: time.Second,
	}
	defer func() {
		if !started {
			transport.CloseIdleConnections()
		}
	}()

	exchangeHTTP := &http.Client{
		Transport:     transport,
		Timeout:       cfg.FliptRequestTimeout,
		CheckRedirect: noRedirect,
	}
	s2sClient := s2s.NewClient(
		cfg.OathkeeperURL,
		s2s.WithHTTPClient(exchangeHTTP),
		s2s.WithTokenPath(cfg.ServiceAccountTokenPath),
	)

	fliptEvaluation := &http.Client{
		Transport:     s2s.NewAuthTransport(s2sClient, "flipt-evaluation/tadoku-api", transport),
		Timeout:       cfg.FliptRequestTimeout,
		CheckRedirect: noRedirect,
	}

	featureFlagMetrics := featureflags.NewMetrics(metrics)
	targets, err := fliptclient.NewTargets(cfg.FliptEnvironment, cfg.FliptNamespace, cfg.FliptTestEnvironment)
	if err != nil && cfg.FliptEnabled {
		return nil, err
	}
	var fliptProvider *fliptclient.Provider
	if cfg.FliptEnabled {
		fliptProvider, err = fliptclient.NewProvider(ctx, fliptclient.Config{
			URL:            cfg.FliptURL,
			Environment:    cfg.FliptEnvironment,
			Namespace:      cfg.FliptNamespace,
			UpdateInterval: cfg.FliptUpdateInterval,
			RequestTimeout: cfg.FliptRequestTimeout,
			StartupTimeout: cfg.FliptStartupTimeout,
			HTTPClient:     fliptEvaluation,
		}, targets, featureFlagMetrics)
		if err != nil {
			logger.Warn("feature flag provider unavailable; using safe defaults", "error", err)
			fliptProvider = nil
		}
	}
	defer func() {
		if !started && fliptProvider != nil {
			closeCtx, cancelClose := context.WithTimeout(context.Background(), cfg.ShutdownTimeout)
			defer cancelClose()
			_ = fliptProvider.Close(closeCtx)
		}
	}()

	startupContext, cancelStartup := context.WithTimeout(ctx, cfg.DialTimeout)
	defer cancelStartup()

	pool, err := postgres.Open(
		startupContext,
		cfg.Postgres.WithApplicationName(cfg.ServiceName).URL(),
		cfg.PostgresMaxConnections,
	)
	if err != nil {
		return nil, fmt.Errorf("open postgres: %s", cfg.Postgres.Redact(err))
	}

	defer func() {
		if !started {
			pool.Close()
		}
	}()

	openedValkey, valkeyErr := valkeyinfra.Open(ctx, cfg.ValkeyURL, cfg.ValkeyTimeout)
	if openedValkey == nil {
		return nil, valkeyErr
	}
	valkeyClient := valkeyinfra.Instrument(openedValkey, metrics)
	defer func() {
		if !started {
			valkeyClient.Close()
		}
	}()
	if valkeyErr != nil {
		logger.Warn("valkey unavailable at startup; starting in degraded mode", "error", valkeyErr)
	}

	if err := ctx.Err(); err != nil {
		return nil, fmt.Errorf("start application: %w", err)
	}

	metrics.MustRegister(
		collectors.NewGoCollector(),
		collectors.NewProcessCollector(collectors.ProcessCollectorOpts{}),
		postgres.NewPoolCollector(pool),
	)

	permissionModel, err := permissionmodel.New()
	if err != nil {
		return nil, err
	}
	permissionTuples := featureauthz.NewRepository(pool)
	permissionChecker := permissions.NewChecker(permissionTuples, permissionModel)
	roles := featureauthz.NewRoles(permissionChecker, permissions.NewRelationships(permissionTuples, permissionModel))

	identityReader := identity.NewReader(pool)
	authzService := featureauthz.NewService(roles, identityReader)

	auditService := featureaudit.NewService(featureaudit.NewRepository(pool))
	announcementsRepository := announcements.NewAnnouncementsRepository(pool)
	contestsRepository := contests.NewContestsRepository(pool)
	jobQueue := jobqueue.NewService(jobqueue.NewRepository(pool))
	languagesRepository := languages.NewLanguagesRepository(pool)
	leaderboardRepository := leaderboard.NewRepository(pool)
	logsRepository := logs.NewLogsRepository(pool)
	pagesRepository := pages.NewPagesRepository(pool)
	postsRepository := posts.NewPostsRepository(pool)
	profileRepository := profile.NewRepository(pool)
	scoringRepository := scoring.NewScoringRepository(pool)

	announcementsService := announcements.NewService(announcementsRepository)
	contestsService := contests.NewService(contestsRepository)
	languagesService := languages.NewService(languagesRepository)
	leaderboardService := leaderboard.NewService(
		leaderboardRepository,
		leaderboard.NewCache(valkeyClient, cfg.ValkeyTimeout),
		contestsService.ContestEnd,
		metrics,
	)
	logsService := logs.NewService(logsRepository, cfg.ScoringEngineEnabled)
	pagesService := pages.NewService(pagesRepository)
	postsService := posts.NewService(postsRepository)
	profileService := profile.NewService(profileRepository, identityReader)
	avatars := profile.NewAvatars(
		identityReader,
		profile.NewAvatarCache(valkeyClient, cfg.ValkeyTimeout),
		profile.NewGravatar(cfg.GravatarURL, &http.Client{
			Transport:     transport,
			Timeout:       gravatarRequestTimeout,
			CheckRedirect: noRedirect,
		}),
	)
	featureFlagService := featureflags.NewEvaluator(fliptProvider, featureFlagMetrics)

	scoringObserver := observability.NewScoringObserver(metrics, logger, cfg.ScoringEngineEnabled)
	scoringService := scoring.NewService(scoringRepository, cfg.ScoringEngineEnabled, scoringObserver)
	identityRepository := identity.NewRepository(pool)
	identityThrottle := identity.NewThrottle(valkeyClient, cfg.ValkeyTimeout)
	if cfg.IdentityRegistrationLimitDisabled {
		identityThrottle.AdmitEveryRegistration()
	}
	identityService := identity.NewService(
		identityRepository,
		identityThrottle,
		cfg.IdentityCookieDomain,
		logger,
	)

	oauthService := oauth.NewService(oauth.NewRepository(pool), oauth.NewThrottle(valkeyClient, cfg.ValkeyTimeout))
	apiApplication := api.New(api.Dependencies{
		Tokens:           tokens.NewService(tokens.NewRepository(pool), cfg.Production),
		Deployment:       cfg.deployment,
		Email:            email.NewService(email.NewRepository(pool), nil, nil),
		JobQueue:         jobQueue,
		Announcements:    announcementsService,
		Audit:            auditService,
		Authorization:    authzService,
		Contests:         contestsService,
		ContestEvents:    contestevents.NewService(contestevents.NewRepository(pool)),
		Leaderboard:      leaderboardService,
		Languages:        languagesService,
		Logs:             logsService,
		OAuth:            oauthService,
		Pages:            pagesService,
		Posts:            postsService,
		Profile:          profileService,
		Avatars:          avatars,
		Scoring:          scoringService,
		FeatureFlags:     featureFlagService,
		DB:               pool,
		Permissions:      permissionChecker,
		Roles:            roles,
		Identity:         identityService,
		IdentityDeletion: identity.NewDeletion(identityRepository),
	})
	rejectBanned := transporthttp.RejectBannedUsers(roles.Admit, logger)

	handler, err := transporthttp.NewHandler(
		apiApplication,
		pool.Ping,
		cfg.RequestTimeout,
		metrics,
		logger,
		authenticate,
		rejectBanned,
		authenticateCallback,
		transporthttp.WithIdentityTrustedProxies(cfg.identityTrustedProxies),
	)
	if err != nil {
		return nil, err
	}

	if err := ctx.Err(); err != nil {
		return nil, fmt.Errorf("start application: %w", err)
	}

	listener, err := net.Listen("tcp", fmt.Sprintf("0.0.0.0:%d", cfg.Port))
	if err != nil {
		return nil, fmt.Errorf("listen for API requests: %w", err)
	}

	metricsListener, err := net.Listen("tcp", fmt.Sprintf("0.0.0.0:%d", cfg.MetricsPort))
	if err != nil {
		_ = listener.Close()
		return nil, fmt.Errorf("start metrics server: %w", err)
	}

	metricsMux := http.NewServeMux()
	metricsMux.Handle("/", promhttp.HandlerFor(metrics, promhttp.HandlerOpts{}))
	metricsMux.HandleFunc("/debug/pprof/", pprof.Index)
	metricsMux.HandleFunc("/debug/pprof/cmdline", pprof.Cmdline)
	metricsMux.HandleFunc("/debug/pprof/profile", pprof.Profile)
	metricsMux.HandleFunc("/debug/pprof/symbol", pprof.Symbol)
	metricsMux.HandleFunc("/debug/pprof/trace", pprof.Trace)
	metricsServer := &http.Server{
		Handler:           metricsMux,
		ReadHeaderTimeout: 5 * time.Second,
		WriteTimeout:      cfg.RequestTimeout,
		IdleTimeout:       cfg.IdleTimeout,
	}

	server := &http.Server{
		Handler:           transporthttp.BindGateRoute(cfg.deployment, handler),
		ReadHeaderTimeout: 5 * time.Second,
		ReadTimeout:       cfg.RequestTimeout,
		WriteTimeout:      cfg.RequestTimeout + time.Second,
		IdleTimeout:       cfg.IdleTimeout,
	}

	app := &application{
		ctx:             ctx,
		cancel:          cancel,
		server:          server,
		listener:        listener,
		serverErrors:    make(chan error, 2),
		metricsServer:   metricsServer,
		metricsListener: metricsListener,
		shutdownTimeout: cfg.ShutdownTimeout,
		transport:       transport,
		pool:            pool,
		valkey:          valkeyClient,
		flipt:           fliptProvider,
		fliptEvaluation: fliptEvaluation,
	}

	go func() {
		if err := server.Serve(listener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			app.serverErrors <- fmt.Errorf("API server stopped: %w", err)
		}
	}()

	go func() {
		if err := metricsServer.Serve(metricsListener); err != nil && !errors.Is(err, http.ErrServerClosed) {
			app.serverErrors <- fmt.Errorf("metrics server stopped: %w", err)
		}
	}()

	started = true
	logger.Info("tadoku-api started",
		"address", listener.Addr(),
		"postgres_max_connections", cfg.PostgresMaxConnections,
	)

	return app, nil
}

func (app *application) wait() error {
	var runErr error
	select {
	case <-app.ctx.Done():
	case runErr = <-app.serverErrors:
	}
	app.cancel()

	shutdownContext, cancelShutdown := context.WithTimeout(context.Background(), app.shutdownTimeout)
	shutdownErr := app.server.Shutdown(shutdownContext)
	cancelShutdown()
	if shutdownErr != nil {
		_ = app.server.Close()
	}

	metricsContext, cancelMetrics := context.WithTimeout(context.Background(), app.shutdownTimeout)
	metricsErr := app.metricsServer.Shutdown(metricsContext)
	cancelMetrics()
	if metricsErr != nil {
		_ = app.metricsServer.Close()
	}

	app.pool.Close()
	app.valkey.Close()
	var fliptErr error
	if app.flipt != nil {
		closeContext, cancelClose := context.WithTimeout(context.Background(), app.shutdownTimeout)
		fliptErr = app.flipt.Close(closeContext)
		cancelClose()
	}
	app.transport.CloseIdleConnections()

	return errors.Join(runErr, shutdownErr, metricsErr, fliptErr)
}

func main() {
	if len(os.Args) > 1 && (os.Args[1] == "-h" || os.Args[1] == "--help") {
		fmt.Println("Usage: tadoku-api. It reads these environment variables:")
		_ = envconfig.Usage("API", &config{})
		fmt.Println(postgresconfig.Usage("API_POSTGRES"))
		return
	}
	logger := slog.New(observability.NewTenantHandler(slog.NewJSONHandler(os.Stdout, nil)))
	ctx, stop := signal.NotifyContext(context.Background(), syscall.SIGINT, syscall.SIGTERM)
	defer stop()

	cfg, err := loadConfig()
	if err != nil {
		logger.Error("load configuration", "error", err)
		os.Exit(1)
	}

	app, err := start(ctx, cfg, logger)
	if err != nil {
		logger.Error("start tadoku-api", "error", err)
		os.Exit(1)
	}

	if err := app.wait(); err != nil {
		logger.Error("stop tadoku-api", "error", err)
		os.Exit(1)
	}
}
