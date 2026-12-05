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

// DeletionEvents lists the deletion request and completion events of targetUserID, oldest first.
func (s *Service) DeletionEvents(ctx context.Context, targetUserID uuid.UUID) ([]TargetEvent, error) {
	return s.repository.ListDeletionEvents(ctx, targetUserID)
}
