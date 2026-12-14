package main

import (
	"context"
	"encoding/json"
	"errors"
	"flag"
	"fmt"
	"io"
	"os"
	"strings"
	"time"

	"github.com/google/uuid"
	"github.com/kelseyhightower/envconfig"
	"github.com/tadoku/tadoku/services/common/postgresconfig"
	"github.com/tadoku/tadoku/services/tadoku-api/features/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/features/oauth"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type repeatedFlag []string

func (f *repeatedFlag) String() string { return strings.Join(*f, " ") }

func (f *repeatedFlag) Set(value string) error {
	*f = append(*f, value)
	return nil
}

func runOAuthToken(ctx context.Context, args []string) error {
	if len(args) == 0 || (args[0] != "issue" && args[0] != "revoke") {
		return errors.New("oauth-token requires issue or revoke")
	}

	action := args[0]
	flags := flag.NewFlagSet("oauth-token "+action, flag.ContinueOnError)
	flags.SetOutput(io.Discard)
	rawTenant := flags.String("tenant", "", "full tenant key")
	var rawUser, rawApp, rawID string
	var rawScopes repeatedFlag
	if action == "issue" {
		flags.StringVar(&rawUser, "user", "", "user UUID")
		flags.StringVar(&rawApp, "app", "", "existing app UUID")
		flags.Var(&rawScopes, "scope", "profile:read, logs:read or logs:write; repeat for more")
	} else {
		flags.StringVar(&rawID, "id", "", "access token UUID")
	}

	if err := flags.Parse(args[1:]); err != nil {
		return err
	}
	if flags.NArg() != 0 {
		return errors.New("unexpected oauth-token arguments")
	}

	key, err := tenant.Parse(*rawTenant)
	if err != nil {
		return err
	}

	var request oauth.DevelopmentToken
	var tokenID uuid.UUID
	if action == "issue" {
		request, err = parseDevelopmentToken(rawUser, rawApp, rawScopes)
		if err != nil {
			return err
		}
	} else {
		tokenID, err = uuid.Parse(rawID)
		if err != nil || tokenID == uuid.Nil {
			return errors.New("revoke requires a nonzero --id UUID")
		}
	}

	cfg := struct {
		Production bool `envconfig:"production" default:"true"`
	}{}
	if err := envconfig.Process("TENANT", &cfg); err != nil {
		return err
	}
	if cfg.Production {
		return errors.New("OAuth development tokens are unavailable in production")
	}

	postgresConfig, err := postgresconfig.Load("TENANT_POSTGRES", "TENANT_POSTGRES_URL")
	if err != nil {
		return err
	}
	host := os.Getenv("TENANT_POSTGRES_HOST")
	if host != "tadoku-dev-db.tdk-dev-data" && host != "127.0.0.1" && host != "localhost" {
		return errors.New("OAuth development tokens require the development database service or loopback")
	}

	pool, err := postgres.Open(ctx, postgresConfig.WithApplicationName("tadoku-tenant-oauth-token").URL(), 1)
	if err != nil {
		return fmt.Errorf("open OAuth token postgres: %s", postgresConfig.Redact(err))
	}
	defer pool.Close()

	service := oauth.NewService(oauth.NewRepository(pool))
	audits := audit.NewService(audit.NewRepository(pool))
	ctx = tenant.WithKey(ctx, key)

	if action == "revoke" {
		return postgres.RunInTransaction(ctx, pool, func(ctx postgres.TxContext) error {
			grant, err := service.RevokeDevelopmentToken(ctx, tokenID, timex.Now(ctx))
			if err != nil || !grant.Revoked {
				return err
			}
			return audits.Record(ctx, audit.Event{
				ActorID: grant.UserID,
				Subject: &grant.UserID,
				Action:  "revoke_oauth_grant",
				Metadata: map[string]any{
					"app_id":   grant.AppID,
					"grant_id": grant.ID,
					"token_id": tokenID,
					"source":   "development_command",
				},
			})
		})
	}

	var issued oauth.IssuedToken
	err = postgres.RunInTransaction(ctx, pool, func(ctx postgres.TxContext) error {
		var err error
		issued, err = service.IssueDevelopmentToken(ctx, request, timex.Now(ctx))
		if err != nil {
			return err
		}
		return audits.Record(ctx, audit.Event{
			ActorID: request.UserID,
			Subject: &request.UserID,
			Action:  "issue_oauth_token",
			Metadata: map[string]any{
				"app_id":   issued.AppID,
				"grant_id": issued.GrantID,
				"token_id": issued.ID,
				"scopes":   issued.Scopes,
				"source":   "development_command",
			},
		})
	})
	if err != nil {
		return err
	}

	return json.NewEncoder(os.Stdout).Encode(struct {
		AccessToken string    `json:"access_token"`
		TokenID     uuid.UUID `json:"token_id"`
		AppID       uuid.UUID `json:"app_id"`
		ExpiresAt   time.Time `json:"expires_at"`
	}{issued.Secret, issued.ID, issued.AppID, issued.ExpiresAt})
}

func parseDevelopmentToken(rawUser, rawApp string, rawScopes []string) (oauth.DevelopmentToken, error) {
	userID, err := uuid.Parse(rawUser)
	if err != nil || userID == uuid.Nil {
		return oauth.DevelopmentToken{}, errors.New("issue requires a nonzero --user UUID")
	}

	request := oauth.DevelopmentToken{UserID: userID}
	if rawApp != "" {
		appID, err := uuid.Parse(rawApp)
		if err != nil || appID == uuid.Nil {
			return oauth.DevelopmentToken{}, errors.New("--app must be a nonzero UUID")
		}
		request.App = &appID
	}

	request.Scopes, err = oauth.ParseScopes(rawScopes)
	return request, err
}
