package profile

import (
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
)

func TestSynchronizeUserUnauthorizedDoesNotWrite(t *testing.T) {
	t.Parallel()

	svc := NewService(nil, nil)
	id, err := svc.SynchronizeUser(
		t.Context(),
		&requestidentity.User{DisplayName: "x"},
		time.Unix(0, 0).UTC(),
	)
	if id != uuid.Nil {
		t.Errorf("id=%v, want nil", id)
	}
	if errx.KindOf(err) != errx.Unauthorized {
		t.Errorf("error=%v kind=%v, want unauthorized", err, errx.KindOf(err))
	}
}

func TestSynchronizeUserRejectsNonStorableDisplayNameBeforeRepository(t *testing.T) {
	t.Parallel()

	const want = "display_name must be valid UTF-8 without a NUL character"
	userID := uuid.MustParse("22222222-2222-4222-8222-222222222222")
	now := time.Date(2026, time.September, 12, 10, 0, 0, 0, time.UTC)
	svc := NewService(nil, nil)

	for _, test := range []struct {
		name        string
		displayName string
	}{
		{name: "NUL", displayName: "Reader\x00One"},
		{name: "invalid UTF-8", displayName: "Reader\xffOne"},
	} {
		t.Run(test.name, func(t *testing.T) {
			user := &requestidentity.User{
				Actor:       requestidentity.Account(userID),
				DisplayName: test.displayName,
				IssuedAt:    now,
			}
			id, err := svc.SynchronizeUser(requestidentity.WithUser(t.Context(), user), user, now)
			if id != uuid.Nil {
				t.Errorf("id=%v, want nil", id)
			}
			if errx.KindOf(err) != errx.InvalidInput || err == nil || err.Error() != want {
				t.Errorf("error=%v (%v), want invalid input %q", err, errx.KindOf(err), want)
			}
		})
	}
}
