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
	"os/signal"
	"strings"
	"syscall"
	"time"

	"github.com/kelseyhightower/envconfig"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/app/tenantlifecycle"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/features/leaderboard"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/flipt"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/fliptmanagement"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/valkey"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

const usage = `usage: tadoku-tenant <command> [flags]

Every --tenant except access-token's and oauth-token's takes a full test tenant key,
<name>/<route>-<8 lowercase hex digits> such as tadoku/branch-0123abcd, and refuses tadoku/prod and bare keys. The
lifecycle rules live in services/tadoku-api/app/tenantlifecycle.

Commands:
  provision --tenant <key> --flipt-features <file>
      Register the tenant, copy production platform scoring and published pages, and seed its Flipt namespace.
  reset-webv3-gate
      Recreate the six development Webv3 gate tenants in the tenant image, with the gate API and worker stopped.
  teardown --tenant <key>
      Delete the tenant's caches, Flipt namespace and rows.
  override set|clear --tenant <key> --component tadoku-worker
      Route the tenant's jobs to its branch worker, or back to the shared one.
  inspect --tenant <key>
      Print whether the tenant is registered, as JSON.
  grant-admin --tenant <key> --user <uuid> [--execute]
      Make an existing user of the tenant its administrator; without --execute, only print the grant. A production
      branch tenant has no administrator, production administrators included, until one is granted. Needs only the
      runtime role's credentials. Refuses a banned user and an account being deleted.
  development-accounts --tenant <key> --admin-id <uuid> --reader-id <uuid>
      Seed Dev Admin as administrator and Dev Reader as a regular user in a development branch tenant.
      Grant both oauth-apps and only Dev Admin contest-moderation in that tenant's Flipt namespace.
  canonical-development-accounts --admin-id <uuid> --reader-id <uuid>
      Seed the canonical Dev Admin and Dev Reader into the development base's tadoku/prod. Existing accounts
      keep their data.
  canonical-development-accounts verify --admin-id <uuid> --reader-id <uuid>
      Change nothing; exit non-zero, listing each drift, when a canonical account no longer signs in with its
      fixture email and password, its display name changed, or its role is not administrator (Dev Admin) or
      none (Dev Reader).
  access-token create|list|revoke --tenant <key> ...
      Manage email access tokens of any tenant, tadoku/prod included; see docs/docs/tadoku-api/tenant-lifecycle.md.
  oauth-token issue --tenant <key> --user <uuid> --scope <scope> [--scope <scope>]... [--app <uuid>]
      Issue a one-hour OAuth access token for an existing user and print it, its ID and its app's ID as JSON.
      Without --app, the token gets a new development app that the user owns. Development databases only.
  oauth-token revoke --tenant <key> --id <token uuid>
      Revoke the token's grant and every token in it.

Provision and teardown of one tenant hold a PostgreSQL lock for their whole run, so they serialize whoever runs
them. development-accounts commits its PostgreSQL transaction, then changes Flipt; rerunning it converges.

Settings:
  %s.
      TENANT_POSTGRES_URL is no longer supported and is refused.
  TENANT_VALKEY_URL: provision and teardown.
  TENANT_FLIPT_MANAGEMENT_URL: provision, teardown and development-accounts; the direct, provisioning-authorized
      Flipt endpoint. The API's service-token route (an oathkeeper-proxy host, or a /flipt or /token-exchange path)
      is refused.
      development-accounts also requires its host to be flipt.tdk-dev-flipt.svc.cluster.local, flipt.tdk-dev-flipt
      or loopback, and checks the Flipt settings before writing to PostgreSQL.
  TENANT_FLIPT_ENVIRONMENT: Flipt environment of tenant namespaces (default test); production is refused.
  TENANT_PRODUCTION: default true, which refuses the development account and oauth-token commands.
  TENANT_POSTGRES_HOST must be tadoku-dev-db.tdk-dev-data or loopback for the development account and oauth-token
      commands.
  TADOKU_DEV_ADMIN_EMAIL, TADOKU_DEV_ADMIN_PASSWORD, TADOKU_DEV_READER_EMAIL, TADOKU_DEV_READER_PASSWORD:
      development fixture credentials (default dev@tadoku.app and reader@tadoku.app, password tadoku).
`

type command struct {
	action    string
	key       tenant.TestKey
	features  string
	component string
}

func parseCommand(args []string) (command, error) {
	if len(args) == 0 {
		return command{}, errors.New("usage: tadoku-tenant <command> [flags]; see tadoku-tenant --help")
	}
	if args[0] == "reset-webv3-gate" {
		if len(args) != 1 {
			return command{}, errors.New("reset-webv3-gate takes no arguments")
		}
		return command{action: args[0], features: "/flipt/features.yaml"}, checkGateEnvironment()
	}
	action := args[0]
	args = args[1:]
	if action == "override" {
		if len(args) == 0 || (args[0] != "set" && args[0] != "clear") {
			return command{}, errors.New("override requires set or clear")
		}
		action += " " + args[0]
		args = args[1:]
	}
	if action != "provision" && action != "teardown" && action != "override set" && action != "override clear" {
		return command{}, errors.New("unknown tenant command")
	}
	flags := flag.NewFlagSet(action, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	rawTenant := flags.String("tenant", "", "full parsed test tenant")
	var result command
	result.action = action
	if action == "provision" {
		flags.StringVar(&result.features, "flipt-features", "", "Flipt seed file")
	}
	if action == "override set" || action == "override clear" {
		flags.StringVar(&result.component, "component", "", "registered worker component")
	}
	if err := flags.Parse(args); err != nil {
		return command{}, err
	}
	if flags.NArg() != 0 {
		return command{}, errors.New("unexpected tenant command arguments")
	}
	key, err := tenant.ParseTestTenant(*rawTenant)
	if err != nil {
		return command{}, err
	}
	result.key = key
	if action == "provision" && result.features == "" {
		return command{}, errors.New("provision requires --flipt-features")
	}
	if (action == "override set" || action == "override clear") && result.component != jobqueue.WorkerComponent {
		return command{}, errors.New("override component is not registered")
	}
	return result, nil
}

type config struct {
	ValkeyURL string `envconfig:"valkey_url" required:"true"`
}

// fliptManagement manages test tenant namespaces through TENANT_FLIPT_MANAGEMENT_URL.
func fliptManagement(httpClient *http.Client) (*fliptmanagement.Client, error) {
	cfg := struct {
		URL         string `envconfig:"flipt_management_url" required:"true"`
		Environment string `envconfig:"flipt_environment" default:"test"`
	}{}
	if err := envconfig.Process("TENANT", &cfg); err != nil {
		return nil, err
	}
	endpoint, err := providerURL(cfg.URL)
	if err != nil {
		return nil, err
	}
	targets, err := flipt.NewTargets("production", "default", cfg.Environment)
	if err != nil {
		return nil, err
	}
	return fliptmanagement.NewClient(fliptmanagement.Config{URL: endpoint, Targets: targets, HTTPClient: httpClient})
}

func run(ctx context.Context, args []string) error {
	if len(args) == 1 && (args[0] == "-h" || args[0] == "--help" || args[0] == "help") {
		_, err := fmt.Fprintf(os.Stdout, usage, postgresconfig.Usage("TENANT_POSTGRES"))
		return err
	}
	if len(args) > 0 && args[0] == "inspect" {
		return runInspect(ctx, args[1:])
	}
	if len(args) > 0 && args[0] == "grant-admin" {
		return runGrantAdmin(ctx, args[1:])
	}
	if len(args) > 0 && args[0] == "development-accounts" {
		return runDevelopmentAccounts(ctx, args[1:], false)
	}
	if len(args) > 0 && args[0] == "canonical-development-accounts" {
		return runDevelopmentAccounts(ctx, args[1:], true)
	}
	if len(args) > 0 && args[0] == "access-token" {
		return runAccessToken(ctx, args[1:])
	}
	if len(args) > 0 && args[0] == "oauth-token" {
		return runOAuthToken(ctx, args[1:])
	}
	command, err := parseCommand(args)
	if err != nil {
		return err
	}
	var features []fliptmanagement.Resource
	if command.features != "" {
		file, err := os.Open(command.features)
		if err != nil {
			return fmt.Errorf("open Flipt features: %w", err)
		}
		features, err = fliptmanagement.ParseFeatures(file)
		closeErr := file.Close()
		if err := errors.Join(err, closeErr); err != nil {
			return fmt.Errorf("parse Flipt features: %w", err)
		}
	}
	postgresConfig, err := postgresconfig.Load("TENANT_POSTGRES", "TENANT_POSTGRES_URL")
	if err != nil {
		return err
	}
	pool, err := postgres.Open(ctx, postgresConfig.WithApplicationName("tadoku-tenant").URL(), 1)
	if err != nil {
		return fmt.Errorf("open tenant postgres: %s", postgresConfig.Redact(err))
	}
	defer pool.Close()
	application := tenantlifecycle.NewApplication(pool, nil, nil)
	if command.action == "override set" {
		return application.SetOverride(ctx, command.key, command.component)
	}
	if command.action == "override clear" {
		return application.ClearOverride(ctx, command.key, command.component)
	}

	cfg := config{}
	if err := envconfig.Process("TENANT", &cfg); err != nil {
		return err
	}
	httpClient := &http.Client{Timeout: 30 * time.Second}
	defer httpClient.CloseIdleConnections()
	management, err := fliptManagement(httpClient)
	if err != nil {
		return err
	}
	client, err := valkey.Open(ctx, cfg.ValkeyURL, time.Second)
	if client != nil {
		defer client.Close()
	}
	if err != nil {
		return err
	}
	application = tenantlifecycle.NewApplication(
		pool,
		leaderboard.NewCache(client, time.Second),
		management,
	)
	if command.action == "provision" {
		return application.Provision(ctx, command.key, features)
	}
	if command.action == "reset-webv3-gate" {
		return application.ResetWebv3Gate(ctx, features, seedGate)
	}
	return application.Teardown(ctx, command.key)
}

// providerURL also refuses the API's Oathkeeper service-token routes to Flipt, which cannot manage namespaces.
func providerURL(raw string) (string, error) {
	parsed, err := url.Parse(raw)
	if err != nil || parsed.Hostname() == "" || (parsed.Scheme != "http" && parsed.Scheme != "https") ||
		parsed.User != nil || parsed.RawQuery != "" || parsed.ForceQuery || strings.Contains(raw, "#") {
		return "", errors.New("tenant provider URL must be absolute HTTP(S) without credentials, query or fragment")
	}
	host, _, _ := strings.Cut(parsed.Hostname(), ".")
	path := strings.TrimRight(parsed.Path, "/") + "/"
	if host == "oathkeeper-proxy" || strings.HasPrefix(path, "/flipt/") || strings.HasPrefix(path, "/token-exchange/") {
		return "", errors.New(
			"TENANT_FLIPT_MANAGEMENT_URL must be the direct Flipt endpoint, not the API's service-token route")
	}
	return strings.TrimRight(raw, "/"), nil
}

func main() {
	ctx, stop := signal.NotifyContext(context.Background(), os.Interrupt, syscall.SIGTERM)
	defer stop()
	ctx, cancel := context.WithTimeout(ctx, 5*time.Minute)
	defer cancel()
	if err := run(ctx, os.Args[1:]); err != nil {
		fmt.Fprintln(os.Stderr, err)
		os.Exit(1)
	}
}
