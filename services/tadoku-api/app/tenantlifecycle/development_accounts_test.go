package tenantlifecycle_test

import (
	"testing"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/app/tenantlifecycle"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

func TestDevelopmentAccountsAgeAfterBaseReseed(t *testing.T) {
	t.Parallel()
	db, err := testpostgres.New(t.Context())
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})
	key := lifecycleKey(t, "reseed")
	admin := identity.DevelopmentAccount{
		ID: uuid.New(), Email: "admin@example.test", DisplayName: "Dev Admin", Password: "tadoku",
	}
	reader := identity.DevelopmentAccount{
		ID: uuid.New(), Email: "reader@example.test", DisplayName: "Dev Reader", Password: "tadoku",
	}
	_, err = db.Pool.Exec(t.Context(), `insert into tenants (key, kind) values ($1, 'test')`, key.String())
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Pool.Exec(t.Context(), `insert into users (tenant, id, display_name, created_at)
		values ('tadoku/prod', $1, 'Dev Reader', now())`, reader.ID)
	if err != nil {
		t.Fatal(err)
	}

	application := tenantlifecycle.NewApplication(db.Pool, nil, nil)
	if err := application.SeedDevelopmentAccounts(t.Context(), key, admin, reader); err != nil {
		t.Fatal(err)
	}
	var old bool
	err = db.Pool.QueryRow(t.Context(), `select created_at < now() - interval '1 month'
		from accounts
		where tenant = $1
		  and user_id = $2`, key.String(), reader.ID).Scan(&old)
	if err != nil || !old {
		t.Fatalf("new branch reader is too young to create contests: %v", err)
	}
}
