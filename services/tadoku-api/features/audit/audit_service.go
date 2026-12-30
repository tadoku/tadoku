package audit

import (
	"context"
	"time"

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
	return s.RecordAt(ctx, event, timex.Now(ctx))
}

func (s *Service) RecordAt(ctx postgres.TxContext, event Event, at time.Time) error {
	event.recordedAt = at
	return s.repository.Create(ctx, event)
}

// The caller authorizes the reader and checks that the user exists.
func (s *Service) ListUserEvents(ctx context.Context, parameters UserEventsParameters) (*UserEventList, error) {
	if err := parameters.Validate(); err != nil {
		return nil, err
	}

	return s.repository.ListUserEvents(ctx, parameters)
}

var appActions = []string{
	"create_oauth_app",
	"update_oauth_app",
	"regenerate_oauth_app_secret",
	"approve_oauth_app",
	"suspend_oauth_app",
	"unsuspend_oauth_app",
	"reject_oauth_app",
}

// AppEvents lists the OAuth app's history, its audit records newest first. The caller authorizes the reader.
func (s *Service) AppEvents(ctx context.Context, appID uuid.UUID) ([]AppEvent, error) {
	return s.repository.ListAppEvents(ctx, appID, appActions)
}

// DeletionEvents lists the deletion request and completion events of targetUserID, oldest first.
func (s *Service) DeletionEvents(ctx context.Context, targetUserID uuid.UUID) ([]TargetEvent, error) {
	return s.repository.ListDeletionEvents(ctx, targetUserID)
}

// RecordCompletedDeletion records that userID's account is deleted, with metadata counting what the deletion removed
// and kept, and erases the display names from the user's rename_user events. It requires the transaction that deletes
// the account, so no display name the user had outlives the account in the audit log.
func (s *Service) RecordCompletedDeletion(ctx postgres.TxContext, userID uuid.UUID, metadata map[string]any) error {
	if err := s.repository.ForgetRenamedDisplayNames(ctx, userID); err != nil {
		return err
	}
	return s.Record(ctx, Event{
		ActorID:  userID,
		Subject:  &userID,
		Action:   "complete_account_deletion",
		Metadata: metadata,
	})
}

// Contest history survives removal of a registration or a log.
func (s *Service) ListContestEvents(ctx context.Context, params ContestEventsParameters) (*ContestEventList, error) {
	result, err := s.repository.ListContestEvents(ctx, params)
	if err != nil {
		return nil, err
	}
	result.NextPageToken = params.Page.NextToken(result.TotalSize)
	return result, nil
}
