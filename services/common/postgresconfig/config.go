package postgresconfig

import (
	"fmt"
	"log/slog"
	"net"
	"net/url"
	"os"
	"strconv"
	"strings"
)

const defaultPort = 5432

var allowedSSLModes = map[string]bool{
	"disable": true, "allow": true, "prefer": true, "require": true,
	"verify-ca": true, "verify-full": true,
}

type Config struct {
	Host, Database, User string
	Password             Secret
	SSLMode              string
	Port                 uint16
	ApplicationName      string
}

type Secret struct{ value string }

func NewSecret(value string) Secret { return Secret{value: value} }

// Reveal is only for handing the plaintext to a provider that requires it.
func (s Secret) Reveal() string { return s.value }

func (Secret) String() string { return "[REDACTED]" }

func (s Secret) Format(f fmt.State, verb rune) { fmt.Fprintf(f, fmt.FormatString(f, verb), s.String()) }

func (s Secret) LogValue() slog.Value { return slog.StringValue(s.String()) }

func (s *Secret) Decode(value string) error {
	*s = NewSecret(value)
	return nil
}

var (
	keys         = []string{"HOST", "PORT", "DATABASE", "USER", "PASSWORD", "SSLMODE"}
	requiredKeys = []string{"HOST", "DATABASE", "USER", "PASSWORD", "SSLMODE"}
)

// Required names the variables Load requires for prefix.
func Required(prefix string) []string {
	names := make([]string, len(requiredKeys))
	for i, key := range requiredKeys {
		names[i] = prefix + "_" + key
	}
	return names
}

// Usage names the variables Load reads for prefix, for a command's --help.
func Usage(prefix string) string {
	names := make([]string, len(keys))
	for i, key := range keys {
		names[i] = prefix + "_" + key
	}
	return fmt.Sprintf("%s: required except PORT (default %d); SSLMODE is a libpq sslmode",
		strings.Join(names, ", "), defaultPort)
}

func Load(prefix, legacyName string) (Config, error) {
	values := make(map[string]string, len(keys))
	for _, key := range keys {
		values[key] = os.Getenv(prefix + "_" + key)
	}
	_, legacyPresent := os.LookupEnv(legacyName)
	if legacyPresent {
		return Config{}, fmt.Errorf("%s is no longer supported; use individual postgres fields", legacyName)
	}

	missing := make([]string, 0)
	for _, key := range requiredKeys {
		if strings.TrimSpace(values[key]) == "" {
			missing = append(missing, prefix+"_"+key)
		}
	}
	if len(missing) > 0 {
		return Config{}, fmt.Errorf("missing postgres configuration: %s", strings.Join(missing, ", "))
	}
	port := defaultPort
	if values["PORT"] != "" {
		parsed, err := strconv.Atoi(values["PORT"])
		if err != nil || parsed < 1 || parsed > 65535 {
			return Config{}, fmt.Errorf("%s_PORT must be an integer between 1 and 65535", prefix)
		}
		port = parsed
	}
	if !allowedSSLModes[values["SSLMODE"]] {
		return Config{}, fmt.Errorf("%s_SSLMODE is invalid", prefix)
	}
	return Config{
		Host:     values["HOST"],
		Port:     uint16(port),
		Database: values["DATABASE"],
		User:     values["USER"],
		Password: NewSecret(values["PASSWORD"]),
		SSLMode:  values["SSLMODE"],
	}, nil
}

// WithApplicationName must use the process identity, not an environment value.
func (c Config) WithApplicationName(name string) Config {
	c.ApplicationName = strings.TrimSpace(name)
	return c
}

func (c Config) URL() Secret {
	u := &url.URL{
		Scheme: "postgres",
		User:   url.UserPassword(c.User, c.Password.Reveal()),
		Host:   net.JoinHostPort(c.Host, strconv.Itoa(int(c.Port))),
		Path:   "/" + c.Database,
	}
	query := u.Query()
	query.Set("sslmode", c.SSLMode)
	if c.ApplicationName != "" {
		query.Set("application_name", c.ApplicationName)
	}
	u.RawQuery = query.Encode()
	return NewSecret(u.String())
}

func (c Config) Redact(value any) string {
	result := fmt.Sprint(value)
	for _, secret := range []string{c.Password.Reveal()} {
		if secret != "" {
			result = strings.ReplaceAll(result, secret, "[REDACTED]")
		}
	}
	return result
}
