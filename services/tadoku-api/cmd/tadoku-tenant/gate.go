package main

import (
	"context"
	"errors"
	"fmt"
	"os"
	"os/exec"
	"strings"

	"github.com/kelseyhightower/envconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

// checkGateEnvironment checks both database clients, one for lifecycle commands and
// one for the SQL fixtures. Both must use the same development database.
func checkGateEnvironment() error {
	cfg := struct {
		Production bool `envconfig:"production" default:"true"`
	}{}
	if err := envconfig.Process("TENANT", &cfg); err != nil {
		return err
	}
	if cfg.Production {
		return errors.New("gate reset is unavailable in production")
	}

	const host = "tadoku-dev-db.tdk-dev-data"
	for name, want := range map[string]string{
		"TENANT_POSTGRES_HOST":        host,
		"TENANT_POSTGRES_DATABASE":    "tadoku",
		"PGHOST":                      host,
		"PGDATABASE":                  "tadoku",
		"TENANT_FLIPT_ENVIRONMENT":    "test",
		"TENANT_FLIPT_MANAGEMENT_URL": "http://flipt.tdk-dev-flipt.svc.cluster.local:8080",
		"TENANT_VALKEY_URL":           "redis://valkey.tdk-dev-data:6379",
	} {
		if os.Getenv(name) != want {
			return fmt.Errorf("gate reset requires development setting %s", name)
		}
	}
	return nil
}

func seedGate(ctx context.Context, key tenant.TestKey) error {
	route := strings.TrimPrefix(key.String(), "tadoku/")
	cmd := exec.CommandContext(ctx, "/tenant.sh", "seed-gate")
	cmd.Env = append(os.Environ(), "DEV_TENANT="+key.String(), "DEV_ROUTE="+route)
	cmd.Stdout, cmd.Stderr = os.Stdout, os.Stderr
	return cmd.Run()
}
