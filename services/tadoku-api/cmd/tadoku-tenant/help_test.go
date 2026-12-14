package main

import (
	"io"
	"os"
	"path/filepath"
	"regexp"
	"strings"
	"testing"

	"github.com/tadoku/tadoku/services/common/postgresconfig"
)

// Every subcommand that takes --tenant refuses tadoku/prod and a key without its name segment before it reads
// configuration or opens a database. access-token and oauth-token are the
// exceptions: access-token manages production email tokens too, and oauth-token serves any development tenant.
func TestTenantSubcommandsRefuseProductionAndBareKeys(t *testing.T) {
	t.Setenv("TENANT_PRODUCTION", "false")
	for _, value := range postgresconfig.Required("TENANT_POSTGRES") {
		t.Setenv(value, "")
	}
	subcommands := map[string][]string{
		"provision":      {"provision", "--flipt-features", "/absent"},
		"teardown":       {"teardown"},
		"override set":   {"override", "set", "--component", "tadoku-worker"},
		"override clear": {"override", "clear", "--component", "tadoku-worker"},
		"inspect":        {"inspect"},
		"development-accounts": {
			"development-accounts", "--admin-id", developmentAdmin, "--reader-id", developmentReader,
		},
		"grant-admin": {"grant-admin", "--user", developmentAdmin, "--execute"},
	}
	tenantRefusal := regexp.MustCompile(`test tenant id must be|tenant key must contain`)
	for name, args := range subcommands {
		for _, refused := range []string{"tadoku/prod", "branch-0123abcd"} {
			err := run(t.Context(), append(append([]string{}, args...), "--tenant", refused))
			if err == nil || !tenantRefusal.MatchString(err.Error()) {
				t.Errorf("%s --tenant %s: error %v, want a tenant refusal", name, refused, err)
			}
		}
		err := run(t.Context(), append(append([]string{}, args...), "--tenant", "tadoku/branch-0123abcd"))
		if err == nil || tenantRefusal.MatchString(err.Error()) {
			t.Errorf("%s refused a full test tenant key, or ran without configuration: %v", name, err)
		}
	}
}

func TestHelpListsSubcommandsAndSettings(t *testing.T) {
	read, write, err := os.Pipe()
	if err != nil {
		t.Fatal(err)
	}
	previous := os.Stdout
	os.Stdout = write
	err = run(t.Context(), []string{"--help"})
	write.Close()
	os.Stdout = previous
	help, readErr := io.ReadAll(read)
	if err != nil || readErr != nil {
		t.Fatalf("--help failed: %v %v", err, readErr)
	}

	wanted := []string{"provision", "teardown", "override set|clear", "inspect", "development-accounts",
		"canonical-development-accounts", "canonical-development-accounts verify", "grant-admin", "access-token",
		"oauth-token issue", "oauth-token revoke"}
	wanted = append(wanted, postgresconfig.Required("TENANT_POSTGRES")...)
	sources, err := filepath.Glob("*.go")
	if err != nil {
		t.Fatal(err)
	}
	setting := regexp.MustCompile(`"(TENANT_[A-Z_]+|TADOKU_DEV_[A-Z_]+)"|envconfig:"([a-z_]+)"`)
	for _, source := range sources {
		if strings.HasSuffix(source, "_test.go") {
			continue
		}
		raw, err := os.ReadFile(source)
		if err != nil {
			t.Fatal(err)
		}
		for _, match := range setting.FindAllStringSubmatch(string(raw), -1) {
			if match[1] != "" {
				wanted = append(wanted, match[1])
			} else {
				wanted = append(wanted, "TENANT_"+strings.ToUpper(match[2]))
			}
		}
	}
	for _, name := range wanted {
		if !strings.Contains(string(help), name) {
			t.Errorf("--help does not mention %s", name)
		}
	}
}
