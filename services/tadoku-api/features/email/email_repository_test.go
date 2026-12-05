package email

import (
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgtype"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/email"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

func TestEmailFromRowRejectsUnknownStatus(t *testing.T) {
	t.Parallel()

	_, err := emailFromRow(queries.FindRow{
		ID:        pgtype.UUID{Bytes: uuid.Nil, Valid: true},
		Tenant:    tenant.Production().String(),
		Template:  "account_recovery",
		Recipient: "reader@example.com",
		Subject:   "subject",
		Body:      "body",
		Params:    []byte(`{}`),
		CreatedAt: pgtype.Timestamptz{Valid: true},
		Status:    "not-a-status",
	})
	if errx.KindOf(err) != errx.Internal {
		t.Errorf("emailFromRow unknown status = %v (%v), want internal", err, errx.KindOf(err))
	}
}

func TestFinishRejectsUnknownDelivery(t *testing.T) {
	t.Parallel()

	err := NewRepository(nil).finish(
		tenant.WithKey(t.Context(), tenant.Production()),
		uuid.Nil,
		Pending{},
	)
	if errx.KindOf(err) != errx.Internal {
		t.Errorf("finish unknown delivery = %v (%v), want internal", err, errx.KindOf(err))
	}
}
