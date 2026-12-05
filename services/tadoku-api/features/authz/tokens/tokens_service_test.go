package tokens

import (
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

func TestCreateRequiresTenant(t *testing.T) {
	t.Parallel()

	_, err := NewService(nil, false).Create(t.Context(), Create{})
	if errx.KindOf(err) != errx.Unavailable || !errors.Is(err, postgres.ErrNoTenant) {
		t.Errorf("Create without tenant = %v, want unavailable wrapping %v", err, postgres.ErrNoTenant)
	}
}

func TestListRequiresTenant(t *testing.T) {
	t.Parallel()

	_, err := NewService(nil, false).List(t.Context())
	if errx.KindOf(err) != errx.Unavailable || !errors.Is(err, postgres.ErrNoTenant) {
		t.Errorf("List without tenant = %v, want unavailable wrapping %v", err, postgres.ErrNoTenant)
	}
}

func TestRevokeRequiresTenant(t *testing.T) {
	t.Parallel()

	err := NewService(nil, false).Revoke(t.Context(), uuid.Nil)
	if errx.KindOf(err) != errx.Unavailable || !errors.Is(err, postgres.ErrNoTenant) {
		t.Errorf("Revoke without tenant = %v, want unavailable wrapping %v", err, postgres.ErrNoTenant)
	}
}

func TestValidTokenNamesAccepted(t *testing.T) {
	t.Parallel()

	names := []string{
		"ops",
		"email-debug_2026",
		"a/b=c+d[e](f){g}",
		strings.Repeat("x", 128),
	}
	for _, name := range names {
		if !validTokenName(name) {
			t.Errorf("validTokenName(%q) = false, want true", name)
		}
	}
}

func TestCreateRejectsInvalidNamesBeforeStorage(t *testing.T) {
	t.Parallel()

	names := []string{
		"",
		"email debug",
		"  ops  ",
		"ops\t",
		"ops\n",
		"ops!",
		"ops.prod",
		"ops@tadoku",
		"été",
		strings.Repeat("x", 129),
	}
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	for _, name := range names {
		// Test safety: a nil repository panics if Create reaches storage.
		request := Create{Name: name, Scopes: []Scope{EmailRead}, ExpiresIn: time.Hour}
		_, err := NewService(nil, false).Create(ctx, request)
		if errx.KindOf(err) != errx.InvalidInput {
			t.Errorf("create %q = %v, want invalid input", name, err)
		}
	}
}
