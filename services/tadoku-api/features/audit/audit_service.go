package audit

import (
	"context"

	"github.com/google/uuid"

	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
)

type Service struct {
	repository *Repository
}

func NewService(repository *Repository) *Service {
	return &Service{repository: repository}
}

func (s *Service) Record(ctx postgres.TxContext, event Event) error {
	event.recordedAt = timex.Now(ctx)
	return s.repository.Create(ctx, event)
}

// The caller authorizes the reader and checks that the user exists.
func (s *Service) ListUserEvents(ctx context.Context, parameters UserEventsParameters) (*UserEventList, error) {
	if err := parameters.Validate(); err != nil {
		return nil, err
	}

	return s.repository.ListUserEvents(ctx, parameters)
}

// DeletionEvents lists the deletion request and completion events of targetUserID, oldest first.
func (s *Service) DeletionEvents(ctx context.Context, targetUserID uuid.UUID) ([]TargetEvent, error) {
	return s.repository.ListDeletionEvents(ctx, targetUserID)
}

// ForgetRenamedDisplayNames requires the transaction that deletes targetUserID's account, so no display name the
// user had outlives the account in the audit log.
func (s *Service) ForgetRenamedDisplayNames(ctx postgres.TxContext, targetUserID uuid.UUID) error {
	return s.repository.ForgetRenamedDisplayNames(ctx, targetUserID)
}
