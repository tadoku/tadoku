package identity_test

import (
	"context"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

func TestRecoveryWithoutTenant(t *testing.T) {
	t.Parallel()

	service := identity.NewService(nil, nil, "tadoku.app", nil)
	ctx := context.Background()

	_, admitErr := service.AdmitRecovery(ctx, identity.Recovery{Email: "user@example.com", IP: "192.0.2.1"})
	_, settingsErr := service.RecoverySettingsURL(ctx, nil)

	if errx.KindOf(admitErr) != errx.Unavailable {
		t.Errorf("AdmitRecovery error = %v, want unavailable", admitErr)
	}
	if errx.KindOf(settingsErr) != errx.Unavailable {
		t.Errorf("RecoverySettingsURL error = %v, want unavailable", settingsErr)
	}
}

func TestInvalidRecoveryLinkRejectsUntrustedAccountOrigin(t *testing.T) {
	t.Parallel()

	service := identity.NewService(nil, nil, "example.test", nil)
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	login, err := service.InvalidRecoveryLink(ctx, nil)
	if err == nil || login.RedirectTo != "" {
		t.Fatalf("refused link returned %q, %v, want no redirect and an error", login.RedirectTo, err)
	}
}
