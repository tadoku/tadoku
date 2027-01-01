package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"
	"net/http"
	"net/url"
	"os"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/kelseyhightower/envconfig"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/app/tenantlifecycle"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/fliptmanagement"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

// Pass canonical only for canonical-development-accounts, the development base seed's explicit entry point.
// The branch task's development-accounts never reaches tadoku/prod.
func runDevelopmentAccounts(ctx context.Context, args []string, canonical bool) error {
	verify := canonical && len(args) > 0 && args[0] == "verify"
	if verify {
		args = args[1:]
	}
	flags := flag.NewFlagSet("development-accounts", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	rawTenant := ""
	if !canonical {
		flags.StringVar(&rawTenant, "tenant", "", "full test tenant")
	}
	admin := flags.String("admin-id", "", "existing development administrator UUID")
	reader := flags.String("reader-id", "", "existing development reader UUID")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected development account arguments")
	}
	var key tenant.TestKey
	if !canonical {
		parsed, err := tenant.ParseTestTenant(rawTenant)
		if err != nil {
			return err
		}
		key = parsed
	}
	adminID, err := uuid.Parse(*admin)
	if err != nil || adminID == uuid.Nil {
		return errors.New("development administrator UUID is required")
	}
	readerID, err := uuid.Parse(*reader)
	if err != nil || readerID == uuid.Nil || readerID == adminID {
		return errors.New("distinct development reader UUID is required")
	}
	cfg := struct {
		Production bool `envconfig:"production" default:"true"`
	}{}
	if err := envconfig.Process("TENANT", &cfg); err != nil {
		return err
	}
	if cfg.Production {
		return errors.New("development accounts are unavailable in production")
	}
	var management *fliptmanagement.Client
	if !canonical {
		fliptURL, err := url.Parse(os.Getenv("TENANT_FLIPT_MANAGEMENT_URL"))
		if err != nil || !slices.Contains(
			[]string{"flipt.tdk-dev-flipt.svc.cluster.local", "flipt.tdk-dev-flipt", "127.0.0.1", "localhost"},
			fliptURL.Hostname(),
		) {
			return errors.New("development accounts require the development Flipt service or loopback")
		}
		httpClient := &http.Client{Timeout: 30 * time.Second}
		defer httpClient.CloseIdleConnections()
		management, err = fliptManagement(httpClient)
		if err != nil {
			return err
		}
	}

	postgresConfig, err := postgresconfig.Load("TENANT_POSTGRES", "TENANT_POSTGRES_URL")
	if err != nil {
		return err
	}
	host := os.Getenv("TENANT_POSTGRES_HOST")
	if host != "tadoku-dev-db.tdk-dev-data" && host != "127.0.0.1" && host != "localhost" {
		return errors.New("development accounts require the development database service or loopback")
	}
	pool, err := postgres.Open(ctx, postgresConfig.WithApplicationName("tadoku-development-accounts").URL(), 1)
	if err != nil {
		return fmt.Errorf("open development postgres: %s", postgresConfig.Redact(err))
	}
	defer pool.Close()

	defaults := func(key, value string) string {
		if v, ok := os.LookupEnv(key); ok {
			return v
		}
		return value
	}
	adminAccount := identity.DevelopmentAccount{
		ID:          adminID,
		Email:       defaults("TADOKU_DEV_ADMIN_EMAIL", "dev@tadoku.app"),
		DisplayName: "Dev Admin",
		Password:    defaults("TADOKU_DEV_ADMIN_PASSWORD", "tadoku"),
	}
	readerAccount := identity.DevelopmentAccount{
		ID:          readerID,
		Email:       defaults("TADOKU_DEV_READER_EMAIL", "reader@tadoku.app"),
		DisplayName: "Dev Reader",
		Password:    defaults("TADOKU_DEV_READER_PASSWORD", "tadoku"),
	}
	if verify {
		err := tenantlifecycle.VerifyCanonicalDevelopmentAccounts(ctx, pool, adminAccount, readerAccount)
		if err != nil {
			return fmt.Errorf("canonical development accounts drifted or could not be read:\n%w", err)
		}
		return nil
	}
	if canonical {
		fixtures := []identity.DevelopmentAccount{adminAccount, readerAccount}
		ctx = tenant.WithKey(ctx, tenant.Production())
		return postgres.RunInTransaction(ctx, pool, func(ctx postgres.TxContext) error {
			return identity.SeedCanonicalDevelopmentAccounts(ctx, identity.NewRepository(pool), fixtures)
		})
	}
	organizer := identity.DevelopmentAccount{
		ID:          uuid.NewSHA1(uuid.NameSpaceURL, []byte(key.String()+"/dev-organizer")),
		Email:       "organizer@example.test",
		DisplayName: "Dev Organizer",
		Password:    readerAccount.Password,
	}
	application := tenantlifecycle.NewApplication(pool, nil, nil)
	if err := application.SeedDevelopmentAccounts(ctx, key, adminAccount, readerAccount, organizer); err != nil {
		return err
	}
	ctx = tenant.WithKey(ctx, key.Key())
	for _, id := range []uuid.UUID{adminID, readerID} {
		if _, err := management.SetNamedUserAccess(ctx, oauthAppsAccess, id, true); err != nil {
			return fmt.Errorf("grant oauth-apps to development account %s in %s: %w", id, key, err)
		}
	}
	for _, id := range []uuid.UUID{adminID, organizer.ID} {
		if _, err := management.SetNamedUserAccess(ctx, contestModerationAccess, id, true); err != nil {
			return fmt.Errorf("grant contest-moderation to development account %s in %s: %w", id, key, err)
		}
	}
	return nil
}

var oauthAppsAccess = fliptmanagement.Segment{
	Key:         "oauth-apps-access",
	Name:        "OAuth apps access",
	Description: "Account IDs explicitly granted OAuth apps access.",
}

var contestModerationAccess = fliptmanagement.Segment{
	Key:         "contest-moderation-access",
	Name:        "Contest moderation access",
	Description: "Administrator account IDs granted contest moderation access.",
}
