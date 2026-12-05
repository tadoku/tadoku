package audit

import (
	"context"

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

// ListUserEvents lists the moderation actions taken by or on the user, newest first. The caller authorizes the
// reader and checks that the user exists.
func (s *Service) ListUserEvents(ctx context.Context, parameters UserEventsParameters) (*UserEventList, error) {
	if err := parameters.Validate(); err != nil {
		return nil, err
	}

	parameters.PageSize = normalizedPageSize(parameters.PageSize)
	return s.repository.ListUserEvents(ctx, parameters)
}
