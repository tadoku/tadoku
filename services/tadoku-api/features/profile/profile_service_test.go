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
