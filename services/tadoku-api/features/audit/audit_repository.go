package audit

import (
	"context"
	"encoding/json"
	"fmt"
	"maps"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/audit"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type Repository struct {
	db *pgxpool.Pool
}

func NewRepository(db *pgxpool.Pool) *Repository {
	return &Repository{db: db}
}

func (r *Repository) Create(ctx postgres.TxContext, event Event) error {
	stored := maps.Clone(event.Metadata)
	if stored == nil {
		stored = map[string]any{}
	}
	delete(stored, "target_user_id")
	if event.Subject != nil {
		stored["target_user_id"] = event.Subject.String()
	}
	metadata, err := json.Marshal(stored)
	if err != nil {
		return fmt.Errorf("marshal audit metadata: %w", err)
	}

	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	err = queries.New(executor).CreateAudit(ctx, queries.CreateAuditParams{
		ActorID:      postgres.UUID(event.ActorID),
		TargetUserID: postgres.NullableUUID(event.Subject),
		Action:       event.Action,
		Metadata:     metadata,
		Description:  event.Description,
		RecordedAt:   postgres.Timestamp(event.recordedAt),
	})
	if err != nil {
		return fmt.Errorf("insert audit: %w", err)
	}

	return nil
}

func (r *Repository) ListDeletionEvents(ctx context.Context, targetUserID uuid.UUID) ([]TargetEvent, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).ListDeletionEvents(ctx, targetUserID.String())
	if err != nil {
		return nil, fmt.Errorf("list audit events: %w", err)
	}
	events := make([]TargetEvent, len(rows))
	for i, row := range rows {
		events[i] = TargetEvent{
			ActorID:     row.UserID.Bytes,
			Action:      row.Action,
			Metadata:    row.Metadata,
			Description: postgres.TextPointer(row.Description),
			CreatedAt:   row.CreatedAt.Time,
		}
	}
	return events, nil
}
