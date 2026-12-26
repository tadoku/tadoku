package main

import (
	"errors"
	"fmt"
	"net/netip"
	"net/url"
	"strings"
	"time"

	"github.com/kelseyhightower/envconfig"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	fliptclient "github.com/tadoku/tadoku/services/tadoku-api/infra/flipt"
	valkeyinfra "github.com/tadoku/tadoku/services/tadoku-api/infra/valkey"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

type config struct {
	Production              bool   `envconfig:"production" default:"true"`
	Branch                  string `envconfig:"branch"`
	deployment              tenant.Deployment
	ScoringEngineEnabled    bool   `envconfig:"scoring_engine_enabled" required:"true"`
	Port                    int    `default:"8000"`
	MetricsPort             int    `envconfig:"metrics_port" default:"9090"`
	ServiceName             string `envconfig:"service_name" default:"tadoku-api"`
	JWKS                    string `required:"true"`
	JWTIssuer               string `envconfig:"jwt_issuer"`
	OathkeeperAuthzToken    string `envconfig:"oathkeeper_authz_token"`
	OathkeeperURL           string `envconfig:"oathkeeper_url" default:"http://oathkeeper-proxy.default:4455"`
	ServiceAccountTokenPath string `envconfig:"service_account_token_path" default:"/var/run/secrets/tokens/token"`
	GravatarURL             string `envconfig:"gravatar_url" default:"https://gravatar.com"`

	FliptEnabled         bool          `envconfig:"flipt_enabled" default:"false"`
	FliptURL             string        `envconfig:"flipt_url" default:"http://oathkeeper-proxy.default:4455/flipt"`
	FliptEnvironment     string        `envconfig:"flipt_environment" default:"local"`
	FliptTestEnvironment string        `envconfig:"flipt_test_environment" default:"test"`
	FliptNamespace       string        `envconfig:"flipt_namespace" default:"default"`
	FliptUpdateInterval  time.Duration `envconfig:"flipt_update_interval" default:"30s"`
	FliptRequestTimeout  time.Duration `envconfig:"flipt_request_timeout" default:"5s"`
	FliptStartupTimeout  time.Duration `envconfig:"flipt_startup_timeout" default:"3s"`

	IdentityCookieDomain      string   `envconfig:"identity_cookie_domain" default:"tadoku.app"`
	IdentityTrustedProxyCIDRs []string `envconfig:"identity_trusted_proxy_cidrs"`
	identityTrustedProxies    []netip.Prefix

	IdentityRegistrationLimitDisabled bool `envconfig:"identity_registration_limit_disabled" default:"false"`

	PostgresMaxConnections int32                 `envconfig:"postgres_max_connections" default:"4"`
	Postgres               postgresconfig.Config `ignored:"true"`
	ValkeyURL              string                `envconfig:"valkey_url"`
	ValkeyTimeout          time.Duration         `envconfig:"valkey_timeout" default:"1s"`

	DialTimeout           time.Duration `envconfig:"dial_timeout" default:"3s"`
	MaxTokenAge           time.Duration `envconfig:"max_token_age" default:"24h"`
	ResponseHeaderTimeout time.Duration `envconfig:"response_header_timeout" default:"10s"`
	RequestTimeout        time.Duration `envconfig:"request_timeout" default:"30s"`
	IdleTimeout           time.Duration `envconfig:"idle_timeout" default:"30s"`
	ShutdownTimeout       time.Duration `envconfig:"shutdown_timeout" default:"10s"`
}

func loadConfig() (config, error) {
	cfg := config{}
	if err := envconfig.Process("API", &cfg); err != nil {
		return config{}, fmt.Errorf("load config: %w", err)
	}

	deployment, err := tenant.ParseDeployment(cfg.Branch)
	if err != nil {
		return config{}, fmt.Errorf("validate config: API_BRANCH: %w", err)
	}
	if deployment.IsGate() && cfg.Production {
		return config{}, errors.New("validate config: the Webv3 gate requires API_PRODUCTION=false")
	}
	cfg.deployment = deployment

	cfg.OathkeeperAuthzToken = strings.TrimSpace(cfg.OathkeeperAuthzToken)
	cfg.ServiceAccountTokenPath = strings.TrimSpace(cfg.ServiceAccountTokenPath)
	if err := cfg.validate(); err != nil {
		return config{}, fmt.Errorf("validate config: %w", err)
	}
	if err := valkeyinfra.ValidateURL(cfg.ValkeyURL); err != nil {
		return config{}, fmt.Errorf("validate config: API_VALKEY_URL: %w", err)
	}
	if cfg.JWTIssuer != "" {
		cfg.JWTIssuer = strings.TrimSpace(cfg.JWTIssuer)
		if cfg.JWTIssuer == "" {
			return config{}, fmt.Errorf("validate config: JWTIssuer must not be blank")
		}
	}
	if cfg.FliptEnabled {
		if strings.TrimSpace(cfg.FliptEnvironment) == "" {
			return config{}, fmt.Errorf("validate config: FliptEnvironment is required")
		}
		if strings.TrimSpace(cfg.FliptNamespace) == "" {
			return config{}, fmt.Errorf("validate config: FliptNamespace is required")
		}
		if strings.TrimSpace(cfg.OathkeeperURL) == "" {
			return config{}, fmt.Errorf("validate config: OathkeeperURL is required")
		}

		_, targetsErr := fliptclient.NewTargets(
			cfg.FliptEnvironment,
			cfg.FliptNamespace,
			cfg.FliptTestEnvironment,
		)
		if targetsErr != nil {
			return config{}, fmt.Errorf("validate config: FliptTestEnvironment: %w", targetsErr)
		}

		cfg.FliptURL, err = providerBaseURL("FliptURL", cfg.FliptURL)
		if err != nil {
			return config{}, err
		}
	}

	if cfg.OathkeeperURL != "" {
		cfg.OathkeeperURL, err = providerBaseURL("OathkeeperURL", cfg.OathkeeperURL)
		if err != nil {
			return config{}, err
		}
	}

	cfg.JWKS, err = providerBaseURL("JWKS", cfg.JWKS)
	if err != nil {
		return config{}, err
	}

	cfg.GravatarURL, err = providerBaseURL("GravatarURL", cfg.GravatarURL)
	if err != nil {
		return config{}, err
	}

	if cfg.IdentityCookieDomain != "tadoku.app" && cfg.IdentityCookieDomain != "tadoku.lab" {
		return config{}, fmt.Errorf("validate config: IdentityCookieDomain must be tadoku.app or tadoku.lab")
	}
	for _, raw := range cfg.IdentityTrustedProxyCIDRs {
		prefix, parseErr := netip.ParsePrefix(raw)
		if parseErr != nil {
			return config{}, fmt.Errorf("validate config: IdentityTrustedProxyCIDRs must contain IP prefixes")
		}
		cfg.identityTrustedProxies = append(cfg.identityTrustedProxies, prefix)
	}
	if cfg.Production && len(cfg.identityTrustedProxies) == 0 {
		return config{}, fmt.Errorf("validate config: production requires IdentityTrustedProxyCIDRs")
	}

	if cfg.IdentityRegistrationLimitDisabled && (cfg.Production || len(cfg.deployment.Keys()) == 0) {
		return config{}, fmt.Errorf(
			"validate config: API_IDENTITY_REGISTRATION_LIMIT_DISABLED needs API_PRODUCTION=false and an API_BRANCH")
	}

	cfg.Postgres, err = postgresconfig.Load("API_POSTGRES", "API_POSTGRES_URL")
	if err != nil {
		return config{}, err
	}

	return cfg, nil
}

func (cfg config) validate() error {
	return errors.Join(
		between("Port", cfg.Port, 1, 65535),
		between("MetricsPort", cfg.MetricsPort, 1, 65535),
		portsMustDiffer(cfg.Port, cfg.MetricsPort),
		between("PostgresMaxConnections", cfg.PostgresMaxConnections, 1, 32),
		notBlank("ServiceName", cfg.ServiceName),
		notBlank("OathkeeperAuthzToken", cfg.OathkeeperAuthzToken),
		notBlank("ServiceAccountTokenPath", cfg.ServiceAccountTokenPath),
		notBlank("ValkeyURL", cfg.ValkeyURL),
		atLeast("FliptUpdateInterval", cfg.FliptUpdateInterval, time.Second),
		atLeast("FliptRequestTimeout", cfg.FliptRequestTimeout, time.Second),
		positive("FliptStartupTimeout", cfg.FliptStartupTimeout),
		positive("ValkeyTimeout", cfg.ValkeyTimeout),
		positive("DialTimeout", cfg.DialTimeout),
		positive("MaxTokenAge", cfg.MaxTokenAge),
		positive("ResponseHeaderTimeout", cfg.ResponseHeaderTimeout),
		positive("RequestTimeout", cfg.RequestTimeout),
		positive("IdleTimeout", cfg.IdleTimeout),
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

func positive(name string, value time.Duration) error {
	if value <= 0 {
		return fmt.Errorf("%s must be positive, got %s", name, value)
	}
	return nil
}

func atLeast(name string, value, low time.Duration) error {
	if value < low {
		return fmt.Errorf("%s must be at least %s, got %s", name, low, value)
	}
	return nil
}

func notBlank(name, value string) error {
	if strings.TrimSpace(value) == "" {
		return fmt.Errorf("%s is required", name)
	}
	return nil
}

func providerBaseURL(name, rawURL string) (string, error) {
	parsedURL, err := url.Parse(rawURL)
	if err != nil || parsedURL.Hostname() == "" || (parsedURL.Scheme != "http" && parsedURL.Scheme != "https") ||
		parsedURL.User != nil || parsedURL.RawQuery != "" || parsedURL.ForceQuery || strings.Contains(rawURL, "#") {
		return "", fmt.Errorf("validate config: %s must be an HTTP(S) URL without credentials, query or fragment", name)
	}
	return strings.TrimRight(rawURL, "/"), nil
}
