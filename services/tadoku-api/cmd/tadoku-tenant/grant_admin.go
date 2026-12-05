package main

import (
	"context"
	"errors"
	"flag"
	"fmt"
	"io"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/app/tenantlifecycle"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

func runGrantAdmin(ctx context.Context, args []string) error {
	flags := flag.NewFlagSet("grant-admin", flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	rawTenant := flags.String("tenant", "", "full test tenant")
	rawUser := flags.String("user", "", "existing user UUID")
	execute := flags.Bool("execute", false, "grant; without it, only print the grant")
	if err := flags.Parse(args); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected grant-admin arguments")
	}
	key, err := tenant.ParseTestTenant(*rawTenant)
	if err != nil {
		return err
	}
	userID, err := uuid.Parse(*rawUser)
	if err != nil || userID == uuid.Nil {
		return errors.New("grant-admin requires a nonzero --user UUID")
	}
	if !*execute {
		fmt.Printf("dry run: would make user %s the administrator of %s; rerun with --execute\n", userID, key)
		return nil
	}
	cfg, err := postgresconfig.Load("TENANT_POSTGRES", "TENANT_POSTGRES_URL")
	if err != nil {
		return err
	}
	pool, err := postgres.Open(ctx, cfg.WithApplicationName("tadoku-tenant-grant-admin").URL().Reveal(), 1)
	if err != nil {
		return fmt.Errorf("open tenant postgres: %s", cfg.Redact(err))
	}
	defer pool.Close()
	return tenantlifecycle.NewApplication(pool, nil, nil).GrantAdmin(ctx, key, userID)
}
