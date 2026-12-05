package identity

import (
	"context"
	"errors"
	"fmt"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"golang.org/x/crypto/bcrypt"
)

type DevelopmentAccount struct {
	ID          uuid.UUID
	Email       string
	DisplayName string
	Password    string
}

// Call only from development provisioning inside its authorized test-tenant transaction.
// Existing fixture UUIDs belong to the branch; reseeding preserves their account data.
func SeedDevelopmentAccounts(
	ctx context.Context,
	repository *Repository,
	key tenant.TestKey,
	fixtures []DevelopmentAccount,
) error {
	current, ok := tenant.FromContext(ctx)
	if !ok || key.String() == "" || current != key.Key() {
		return errors.New("development accounts require their parsed test tenant")
	}
	return seedDevelopmentAccounts(ctx, repository, fixtures)
}

// Call only from the development base seed, inside its production-tenant transaction; production has no development
// fixtures. Existing canonical accounts keep their data.
func SeedCanonicalDevelopmentAccounts(
	ctx context.Context,
	repository *Repository,
	fixtures []DevelopmentAccount,
) error {
	if current, ok := tenant.FromContext(ctx); !ok || current != tenant.Production() {
		return errors.New("canonical development accounts require the production tenant")
	}
	return seedDevelopmentAccounts(ctx, repository, fixtures)
}

// VerifyCanonicalDevelopmentAccounts reads the development base's production tenant and returns one drift per fixture
// whose email does not sign in to the fixture's account with its password or whose display name changed, and err
// when it cannot read them.
func VerifyCanonicalDevelopmentAccounts(
	ctx context.Context,
	repository *Repository,
	fixtures []DevelopmentAccount,
) (drift []error, err error) {
	if current, ok := tenant.FromContext(ctx); !ok || current != tenant.Production() {
		return nil, errors.New("canonical development accounts require the production tenant")
	}
	for _, fixture := range fixtures {
		email, err := ParseEmail(fixture.Email)
		if err != nil {
			return nil, err
		}
		found, err := repository.credentials(ctx, email)
		if errors.Is(err, errAccountNotFound) {
			drift = append(drift, fmt.Errorf("%s: no account for %s", fixture.DisplayName, fixture.Email))
			continue
		}
		if err != nil {
			return nil, err
		}
		switch {
		case found.account.ID != fixture.ID:
			drift = append(drift,
				fmt.Errorf("%s: %s belongs to user %s", fixture.DisplayName, fixture.Email, found.account.ID))
		case !found.status.usable():
			drift = append(drift, fmt.Errorf("%s: account cannot sign in", fixture.DisplayName))
		case bcrypt.CompareHashAndPassword([]byte(found.passwordHash), []byte(fixture.Password)) != nil:
			drift = append(drift, fmt.Errorf("%s: password changed", fixture.DisplayName))
		}
		if found.account.DisplayName.value != fixture.DisplayName {
			drift = append(drift,
				fmt.Errorf("%s: display name is %q", fixture.DisplayName, found.account.DisplayName.value))
		}
	}
	return drift, nil
}

func seedDevelopmentAccounts(ctx context.Context, repository *Repository, fixtures []DevelopmentAccount) error {
	for _, fixture := range fixtures {
		email, err := ParseEmail(fixture.Email)
		if err != nil {
			return err
		}
		name, err := ParseDisplayName(fixture.DisplayName)
		if err != nil {
			return err
		}
		if fixture.ID == uuid.Nil || len(fixture.Password) == 0 || len(fixture.Password) > 72 {
			return errors.New("development fixture requires an ID and a password of 1–72 bytes")
		}

		exists, err := repository.developmentAccountExists(ctx, fixture.ID)
		if err != nil {
			return err
		}
		if exists {
			continue
		}

		hash, err := bcrypt.GenerateFromPassword([]byte(fixture.Password), 12)
		if err != nil {
			return errors.New("hash development fixture password")
		}
		if err := repository.seedDevelopmentUser(ctx, fixture.ID, name); err != nil {
			return err
		}
		if err := repository.seedDevelopmentAccount(ctx, fixture.ID, email, string(hash)); err != nil {
			return err
		}
	}
	return nil
}
