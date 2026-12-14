package e2e_test

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"log/slog"
	"net"
	"net/http"
	"net/http/httptest"
	"net/netip"
	"os"
	"path/filepath"
	"slices"
	"strings"
	"testing"
	"time"

	"github.com/golang-jwt/jwt/v4"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/prometheus/client_golang/prometheus"
	apiapp "github.com/tadoku/tadoku/services/tadoku-api/app/api"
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
	featureprofile "github.com/tadoku/tadoku/services/tadoku-api/features/profile"
	"github.com/tadoku/tadoku/services/tadoku-api/features/scoring"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/emailrender"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/observability"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/featureflags"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/serialtest"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testflipt"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
	transport "github.com/tadoku/tadoku/services/tadoku-api/transport/http"
	valkeygo "github.com/valkey-io/valkey-go"
)

var api *suite
var scoringEnabledHandler http.Handler
var authenticationJWKS *httptest.Server
var flipt *testflipt.Fixture
var leaderboardValkey *leaderboardValkeyFixture
var gravatar *gravatarFixture
var emailRendering *emailrender.Renderer

const callbackToken = "test-oathkeeper-callback-token"

func TestMain(m *testing.M) {
	flag.Parse()
	os.Exit(runTests(m))
}

func runTests(m *testing.M) (code int) {
	if *updateGoldens && os.Getenv("CI") != "" {
		fmt.Fprintln(os.Stderr, "-update-goldens is disabled in CI")
		return 1
	}

	var cleanupErr error
	defer func() {
		if cleanupErr != nil {
			fmt.Fprintln(os.Stderr, cleanupErr)
			if code == 0 {
				code = 1
			}
		}
	}()

	jwks, err := fixtureJWKS()
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	authenticationJWKS = httptest.NewServer(http.HandlerFunc(func(w http.ResponseWriter, _ *http.Request) {
		w.Header().Set("Content-Type", "application/json")
		_, _ = w.Write(jwks)
	}))
	defer authenticationJWKS.Close()
	ctx, cancel := context.WithCancel(context.Background())
	defer cancel()
	flipt = testflipt.New()
	defer flipt.Close()
	gravatar = newGravatarFixture()
	defer gravatar.close()
	renderer := newEmailRenderer()
	defer renderer.close()
	emailRendering, err = emailrender.New(renderer.url, 5*time.Second)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	leaderboardValkey, err = newLeaderboardValkeyFixture(ctx)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer func() { cleanupErr = errors.Join(cleanupErr, leaderboardValkey.close()) }()

	api, err = newTestAPI(ctx)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	defer func() { cleanupErr = errors.Join(cleanupErr, api.db.Close()) }()
	if err := resetRelationships(ctx, api.db.Pool); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	if migrationSchema, err = schemaObjects(ctx); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}

	scoringRouter, _, err := newTestRouterWithLeaderboardService(
		ctx,
		api.db.AppPool,
		api.db.AppPool,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		true,
		api.leaderboard,
		tenant.Deployment{},
	)
	if err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	scoringEnabledHandler = sharedRouter{next: scoringRouter}

	jwt.TimeFunc = fixtureTime
	if code = m.Run(); code != 0 {
		return code
	}
	// Test safety: parallel scenarios run after every serial reset, so the final relationships show whether one wrote
	// the production baseline.
	if err := checkProductionBaseline(ctx, api.db.Pool); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	if err := leftoverSharedState(ctx); err != nil {
		fmt.Fprintln(os.Stderr, err)
		return 1
	}
	return 0
}

type suite struct {
	db          *testpostgres.Database
	flipt       *testflipt.Fixture
	handler     http.Handler
	profile     *featureprofile.Service
	leaderboard *leaderboard.Service
}

func newTestAPI(ctx context.Context) (_ *suite, err error) {
	db, err := testpostgres.New(ctx)
	if err != nil {
		return nil, err
	}
	complete := false
	defer func() {
		if !complete {
			err = errors.Join(err, db.Close())
		}
	}()
	leaderboardService := leaderboard.NewService(
		leaderboard.NewRepository(db.AppPool),
		leaderboard.NewCache(leaderboardValkey.client, time.Second),
		prometheus.NewRegistry(),
	)
	handler, profileService, err := newTestRouterWithLeaderboardService(
		ctx,
		db.AppPool,
		db.AppPool,
		slog.New(slog.NewTextHandler(io.Discard, nil)),
		false,
		leaderboardService,
		tenant.Deployment{},
	)
	if err != nil {
		return nil, err
	}

	api := &suite{
		db:          db,
		flipt:       flipt,
		handler:     sharedRouter{next: handler},
		profile:     profileService,
		leaderboard: leaderboardService,
	}
	complete = true
	return api, nil
}

func newTestRouterWithLogger(
	ctx context.Context,
	pool *pgxpool.Pool,
	auditPool *pgxpool.Pool,
	logger *slog.Logger,
	options ...routerOption,
) (*transport.Router, *featureprofile.Service, error) {
	return newTestRouterWithScoringEngine(ctx, pool, auditPool, logger, false, options...)
}

func newTestRouterWithScoringEngine(
	ctx context.Context,
	pool *pgxpool.Pool,
	auditPool *pgxpool.Pool,
	logger *slog.Logger,
	scoringEngineEnabled bool,
	options ...routerOption,
) (*transport.Router, *featureprofile.Service, error) {
	return newTestRouterWithLeaderboard(
		ctx,
		pool,
		auditPool,
		logger,
		scoringEngineEnabled,
		leaderboardValkey.client,
		time.Second,
		options...,
	)
}

func newTestRouterWithLeaderboard(
	ctx context.Context,
	pool *pgxpool.Pool,
	auditPool *pgxpool.Pool,
	logger *slog.Logger,
	scoringEngineEnabled bool,
	valkeyClient valkeygo.Client,
	valkeyTimeout time.Duration,
	options ...routerOption,
) (*transport.Router, *featureprofile.Service, error) {
	leaderboardService := leaderboard.NewService(
		leaderboard.NewRepository(pool),
		leaderboard.NewCache(valkeyClient, valkeyTimeout),
		prometheus.NewRegistry(),
	)
	return newTestRouterWithLeaderboardService(
		ctx,
		pool,
		auditPool,
		logger,
		scoringEngineEnabled,
		leaderboardService,
		tenant.Deployment{},
		options...,
	)
}

func newTestRouterWithLeaderboardService(
	ctx context.Context,
	pool *pgxpool.Pool,
	auditPool *pgxpool.Pool,
	logger *slog.Logger,
	scoringEngineEnabled bool,
	leaderboardService *leaderboard.Service,
	deployment tenant.Deployment,
	options ...routerOption,
) (*transport.Router, *featureprofile.Service, error) {
	endpoints := routerEndpoints{
		permissions:    pool,
		jwks:           authenticationJWKS.URL,
		identityValkey: leaderboardValkey.client,
		avatarValkey:   leaderboardValkey.client,
	}
	for _, option := range options {
		option(&endpoints)
	}

	permissionModel, err := permissionmodel.New()
	if err != nil {
		return nil, nil, err
	}
	permissionChecker := permissions.NewChecker(featureauthz.NewRepository(endpoints.permissions), permissionModel)
	relationships := permissions.NewRelationships(featureauthz.NewRepository(pool), permissionModel)
	roles := featureauthz.NewRoles(permissionChecker, relationships)
	identities := identity.NewReader(pool)

	authzService := featureauthz.NewService(roles, identities)
	auditService := featureaudit.NewService(featureaudit.NewRepository(auditPool))

	announcementsRepository := announcements.NewAnnouncementsRepository(pool)
	contestsRepository := contests.NewContestsRepository(pool)
	jobQueue := jobqueue.NewService(jobqueue.NewRepository(pool))
	languagesRepository := languages.NewLanguagesRepository(pool)
	logsRepository := logs.NewLogsRepository(pool)
	pagesRepository := pages.NewPagesRepository(pool)
	postsRepository := posts.NewPostsRepository(pool)
	profileRepository := featureprofile.NewRepository(pool)
	scoringRepository := scoring.NewScoringRepository(pool)

	announcementsService := announcements.NewService(announcementsRepository)
	contestsService := contests.NewService(contestsRepository)
	languagesService := languages.NewService(languagesRepository)
	logsService := logs.NewService(logsRepository, scoringEngineEnabled)
	pagesService := pages.NewService(pagesRepository)
	postsService := posts.NewService(postsRepository)
	profileService := featureprofile.NewService(profileRepository, identities)
	avatars := featureprofile.NewAvatars(
		identities,
		featureprofile.NewAvatarCache(endpoints.avatarValkey, time.Second),
		featureprofile.NewGravatar(gravatar.server.URL, &http.Client{Timeout: gravatarTimeout}),
	)
	featureFlagsService := featureflags.NewEvaluator(flipt, nil)

	registry := prometheus.NewRegistry()
	scoringObserver := observability.NewScoringObserver(registry, logger, scoringEngineEnabled)
	scoringService := scoring.NewService(scoringRepository, scoringEngineEnabled, scoringObserver)
	identityRepository := identity.NewRepository(pool)
	identityService := identity.NewService(
		identityRepository,
		identity.NewThrottle(endpoints.identityValkey, time.Second),
		"tadoku.lab",
		logger,
	)

	production := true
	if endpoints.production != nil {
		production = *endpoints.production
	}
	oauthService := oauth.NewService(
		oauth.NewRepository(pool),
		oauth.NewThrottle(endpoints.identityValkey, time.Second),
	)
	application := apiapp.New(apiapp.Dependencies{
		Tokens:           tokens.NewService(tokens.NewRepository(pool), production),
		Deployment:       deployment,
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
		FeatureFlags:     featureFlagsService,
		DB:               pool,
		Permissions:      permissionChecker,
		Roles:            roles,
		Identity:         identityService,
		IdentityDeletion: identity.NewDeletion(identityRepository),
	})

	authenticate, err := transport.NewJWTAuthentication(
		ctx,
		endpoints.jwks,
		time.Second,
		24*time.Hour,
		"http://oathkeeper-api/",
		deployment,
		logger,
	)
	if err != nil {
		return nil, nil, err
	}

	rejectBanned := transport.RejectBannedUsers(roles.Admit, logger)
	authenticateCallback, err := transport.NewCallbackAuthentication(callbackToken)
	if err != nil {
		return nil, nil, err
	}

	handler, err := transport.NewHandler(
		application,
		pool.Ping,
		30*time.Second,
		registry,
		logger,
		authenticate,
		rejectBanned,
		authenticateCallback,
		transport.WithIdentityTrustedProxies([]netip.Prefix{netip.MustParsePrefix("10.42.0.0/16")}),
	)
	if err != nil {
		return nil, nil, fmt.Errorf("create API handler: %w", err)
	}
	handler.HandleFunc("GET /test/authentication", observeIdentity)
	handler.HandleFunc("GET /test/banned", observeIdentity)
	return handler, profileService, nil
}

func (s *suite) reset(t *testing.T, caseDir string) {
	t.Helper()
	serialtest.Require(t, "the shared database, Valkey and Flipt reset")
	requireKnownCaseFiles(t, caseDir)
	if caseDir != "" {
		for _, file := range roleSetups(t, caseDir) {
			t.Fatalf("%s seeds a scenario role; run the case with runScenarioCase", file)
		}
	}

	var postgresSeeds, relationshipSeeds []string
	if caseDir != "" {
		postgresSeeds = fixtureSeeds(caseDir, "setup.sql")
		relationshipSeeds = fixtureSeeds(caseDir, "relationships.json")
	}
	postgresSeeds = append(postgresSeeds, "testdata/accounts.sql")
	if caseDir != "" {
		postgresSeeds = append(postgresSeeds, fixtureSeeds(caseDir, "finalize.sql")...)
	}
	if s.db != nil {
		s.resetDatabase(t, t.Context(), postgresSeeds, relationshipSeeds...)
	}
	if leaderboardValkey != nil {
		if err := leaderboardValkey.reset(t.Context()); err != nil {
			t.Fatal(err)
		}
	}
	s.resetProfileService()
	s.resetLeaderboardService()
	if s.flipt != nil {
		s.flipt.Reset()
	}
}

// resetDatabase is the suite's only PostgreSQL reset: it loads postgresSeeds, then replaces every relationship with
// the production baseline and relationshipSeeds, so the last serial reset leaves the baseline for the parallel phase.
func (s *suite) resetDatabase(t testing.TB, ctx context.Context, postgresSeeds []string, relationshipSeeds ...string) {
	t.Helper()
	if liveScenarios.Load() != 0 {
		t.Fatalf("a scenario never resets the shared database; seed its own tenants with s.seed")
	}
	databaseResets.Add(1)
	serialtest.Require(t, "the shared database reset")
	if err := s.db.Reset(ctx, postgresSeeds...); err != nil {
		t.Fatal(err)
	}
	if err := resetRelationships(ctx, s.db.Pool, relationshipSeeds...); err != nil {
		t.Fatal(err)
	}
}

// resetLeaderboardService forgets the production boards the shared service remembers, because a reset restarts the
// production tenant's board versions.
func (s *suite) resetLeaderboardService() {
	if s.leaderboard != nil {
		*s.leaderboard = *leaderboard.NewService(
			leaderboard.NewRepository(s.db.AppPool),
			leaderboard.NewCache(leaderboardValkey.client, time.Second),
			prometheus.NewRegistry(),
		)
	}
}

func (s *suite) resetProfileService() {
	if s.profile != nil {
		*s.profile = *featureprofile.NewService(
			featureprofile.NewRepository(s.db.AppPool),
			identity.NewReader(s.db.AppPool),
		)
	}
}

// fixtureSeeds resolves a case seed: the case directory's file replaces the operation directory's file of the same
// name, a zero-byte case file opts out of it, and a missing one inherits it.
func fixtureSeeds(caseDir, name string) []string {
	caseSeed := filepath.Join(caseDir, name)
	info, err := os.Stat(caseSeed)
	if err == nil && info.Mode().IsRegular() && info.Size() == 0 {
		return nil
	}
	if !errors.Is(err, os.ErrNotExist) {
		return []string{caseSeed}
	}
	if _, err := os.Lstat(caseSeed); !errors.Is(err, os.ErrNotExist) {
		return []string{caseSeed}
	}
	return []string{filepath.Join(filepath.Dir(caseDir), name)}
}

func requireKnownCaseFiles(t *testing.T, caseDir string) {
	t.Helper()
	if caseDir == "" {
		return
	}

	if err := checkKnownCaseFiles(caseDir); err != nil {
		t.Fatal(err)
	}
}

var caseFiles = []string{"request.http", "golden.http", "setup.sql", "finalize.sql", "relationships.json"}

// checkKnownCaseFiles rejects files caseFiles does not list in a golden case directory,
// testdata/<operation>/<status>_<description>/: request.http and golden.http, and optionally setup.sql,
// finalize.sql and relationships.json. The operation directory may hold setup.sql and relationships.json for all
// its cases (see fixtureSeeds) and setup.<role>.sql for a scenario role's tenant (see roleSetups).
func checkKnownCaseFiles(caseDir string) error {
	entries, err := os.ReadDir(caseDir)
	if err != nil {
		return err
	}

	for _, entry := range entries {
		if !slices.Contains(caseFiles, entry.Name()) {
			return fmt.Errorf("unknown entry %q in case directory %s; a case holds only %s",
				entry.Name(), caseDir, strings.Join(caseFiles, ", "))
		}
	}

	return nil
}

func TestRequireKnownCaseFilesRejectsUnknownFilename(t *testing.T) {
	dir := t.TempDir()
	if err := os.WriteFile(filepath.Join(dir, "relationship.json"), nil, 0o644); err != nil {
		t.Fatal(err)
	}

	err := checkKnownCaseFiles(dir)
	if err == nil {
		t.Fatal("expected unknown filename to fail")
	}

	want := fmt.Sprintf("unknown entry %q in case directory %s; a case holds only %s",
		"relationship.json", dir, strings.Join(caseFiles, ", "))
	if err.Error() != want {
		t.Fatalf("error = %q, want %q", err, want)
	}
}

func TestRequireKnownCaseFilesRejectsUnexpectedDirectory(t *testing.T) {
	dir := t.TempDir()
	if err := os.Mkdir(filepath.Join(dir, "extra"), 0o755); err != nil {
		t.Fatal(err)
	}

	err := checkKnownCaseFiles(dir)
	if err == nil {
		t.Fatal("expected unexpected directory to fail")
	}

	want := fmt.Sprintf("unknown entry %q in case directory %s; a case holds only %s", "extra", dir,
		strings.Join(caseFiles, ", "))
	if err.Error() != want {
		t.Fatalf("error = %q, want %q", err, want)
	}
}

func TestFixtureSeed(t *testing.T) {
	testdata := t.TempDir()
	operationDir := filepath.Join(testdata, "Operation")
	caseDir := filepath.Join(operationDir, "200_case")
	if err := os.MkdirAll(caseDir, 0o755); err != nil {
		t.Fatal(err)
	}

	operationSeed := filepath.Join(operationDir, "setup.sql")
	if err := os.WriteFile(operationSeed, []byte("operation"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := fixtureSeeds(caseDir, "setup.sql"); len(got) != 1 || got[0] != operationSeed {
		t.Errorf("fallback seeds = %v, want [%s]", got, operationSeed)
	}

	caseSeed := filepath.Join(caseDir, "setup.sql")
	if err := os.WriteFile(caseSeed, []byte("case"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := fixtureSeeds(caseDir, "setup.sql"); len(got) != 1 || got[0] != caseSeed {
		t.Errorf("case override = %v, want [%s]", got, caseSeed)
	}
	if err := os.WriteFile(caseSeed, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := checkKnownCaseFiles(caseDir); err != nil {
		t.Errorf("zero-byte sentinel rejected by case guard: %v", err)
	}
	if got := fixtureSeeds(caseDir, "setup.sql"); len(got) != 0 {
		t.Errorf("zero-byte override = %v, want no seeds", got)
	}

	if err := os.Remove(caseSeed); err != nil {
		t.Fatal(err)
	}
	emptyTarget := filepath.Join(testdata, "empty.sql")
	if err := os.WriteFile(emptyTarget, nil, 0o644); err != nil {
		t.Fatal(err)
	}
	if err := os.Symlink(emptyTarget, caseSeed); err != nil {
		t.Fatal(err)
	}
	if got := fixtureSeeds(caseDir, "setup.sql"); len(got) != 0 {
		t.Errorf("symlinked zero-byte override = %v, want no seeds", got)
	}
	if err := os.Remove(emptyTarget); err != nil {
		t.Fatal(err)
	}
	if got := fixtureSeeds(caseDir, "setup.sql"); len(got) != 1 || got[0] != caseSeed {
		t.Errorf("dangling case override = %v, want unreadable case seed [%s]", got, caseSeed)
	}
	if err := os.Remove(caseSeed); err != nil {
		t.Fatal(err)
	}
	if err := os.Remove(operationSeed); err != nil {
		t.Fatal(err)
	}
	if err := os.WriteFile(filepath.Join(testdata, "setup.sql"), []byte("global"), 0o644); err != nil {
		t.Fatal(err)
	}
	if got := fixtureSeeds(caseDir, "setup.sql"); len(got) != 1 || got[0] != operationSeed {
		t.Errorf("bounded fallback = %v, want missing operation seed [%s]", got, operationSeed)
	}
}

func openClosedPool(t *testing.T, dsn string) *pgxpool.Pool {
	t.Helper()
	pool, err := pgxpool.New(t.Context(), dsn)
	if err != nil {
		t.Fatal(err)
	}
	pool.Close()
	return pool
}

func openUnreachablePool(t *testing.T, dsn string) *pgxpool.Pool {
	t.Helper()
	config, err := pgxpool.ParseConfig(dsn)
	if err != nil {
		t.Fatal(err)
	}

	listener, err := net.Listen("tcp", "127.0.0.1:0")
	if err != nil {
		t.Fatal(err)
	}
	address := listener.Addr().(*net.TCPAddr)
	if err := listener.Close(); err != nil {
		t.Fatal(err)
	}
	config.ConnConfig.Host = address.IP.String()
	config.ConnConfig.Port = uint16(address.Port)
	config.ConnConfig.Fallbacks = nil

	pool, err := pgxpool.NewWithConfig(t.Context(), config)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(pool.Close)
	return pool
}
