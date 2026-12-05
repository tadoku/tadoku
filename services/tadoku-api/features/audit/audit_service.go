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

// TargetEvents lists the audit events whose metadata names targetUserID, oldest first.
func (s *Service) TargetEvents(ctx context.Context, targetUserID uuid.UUID) ([]TargetEvent, error) {
	return s.repository.ListTargetEvents(ctx, targetUserID)
}
