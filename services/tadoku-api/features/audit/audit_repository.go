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

func (r *Repository) ListUserEvents(ctx context.Context, parameters UserEventsParameters) (*UserEventList, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListUserAuditEvents(ctx, queries.ListUserAuditEventsParams{
		UserID:                postgres.UUID(parameters.UserID),
		Category:              string(parameters.Category),
		IncludeLogCorrections: parameters.IncludeLogCorrections,
		StartFrom:             parameters.Page.Offset32(),
		PageSize:              int32(parameters.Page.Size()),
	})
	if err != nil {
		return nil, fmt.Errorf("list user audit events: %w", err)
	}

	result := &UserEventList{Events: make([]UserEvent, 0, len(rows))}
	for _, row := range rows {
		result.TotalSize = int(row.TotalSize)
		result.Counts = CategoryCounts{
			All:      int(row.AllCount),
			Bans:     int(row.BansCount),
			Deletion: int(row.DeletionCount),
		}
		if !row.ID.Valid {
			continue
		}

		event := UserEvent{
			ID:         uuid.UUID(row.ID.Bytes),
			OccurredAt: row.CreatedAt.Time,
			Action:     row.Action.String,
			Actor:      User{ID: uuid.UUID(row.ActorID.Bytes), DisplayName: postgres.TextPointer(row.ActorDisplayName)},
			Reason:     postgres.TextPointer(row.Reason),
		}
		if row.OldDisplayName.Valid && row.NewDisplayName.Valid {
			event.Rename = &Rename{From: row.OldDisplayName.String, To: row.NewDisplayName.String}
		}
		if row.SubjectID.Valid {
			event.Subject = &User{
				ID:          uuid.UUID(row.SubjectID.Bytes),
				DisplayName: postgres.TextPointer(row.SubjectDisplayName),
			}
		}
		result.Events = append(result.Events, event)
	}
	result.NextPageToken = parameters.Page.NextToken(result.TotalSize)
	return result, nil
}

func (r *Repository) ListDeletionEvents(ctx context.Context, targetUserID uuid.UUID) ([]TargetEvent, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).ListDeletionEvents(ctx, postgres.UUID(targetUserID))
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

// ForgetRenamedDisplayNames removes the old and new display names from the rename_user events of targetUserID.
func (r *Repository) ForgetRenamedDisplayNames(ctx postgres.TxContext, targetUserID uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	if err := queries.New(executor).ForgetRenamedDisplayNames(ctx, postgres.UUID(targetUserID)); err != nil {
		return fmt.Errorf("forget renamed display names: %w", err)
	}
	return nil
}

func (r *Repository) ListAppEvents(ctx context.Context, appID uuid.UUID, actions []string) ([]AppEvent, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListAppAuditEvents(ctx, queries.ListAppAuditEventsParams{
		AppID:   postgres.UUID(appID),
		Actions: actions,
	})
	if err != nil {
		return nil, fmt.Errorf("list audit events of app %s: %w", appID, err)
	}
	events := make([]AppEvent, len(rows))
	for i, row := range rows {
		actor := User{ID: row.ActorID.Bytes}
		if row.ActorDisplayName != "" {
			actor.DisplayName = &row.ActorDisplayName
		}
		events[i] = AppEvent{
			ID:         row.ID.Bytes,
			OccurredAt: row.CreatedAt.Time,
			Action:     row.Action,
			Actor:      actor,
			Reason:     row.Reason,
		}
	}
	return events, nil
}

func (r *Repository) ListContestEvents(ctx context.Context, params ContestEventsParameters) (*ContestEventList, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	rows, err := queries.New(executor).ListContestAuditEvents(ctx, queries.ListContestAuditEventsParams{
		IncludeRegistrationUpdates: params.IncludeRegistrationUpdates,
		IncludeLogCorrections:      params.IncludeLogCorrections,
		ContestID:                  postgres.UUID(params.ContestID),
		SubjectID:                  postgres.NullableUUID(params.SubjectID),
		StartFrom:                  params.Page.Offset32(),
		PageSize:                   int32(params.Page.Size()),
	})
	if err != nil {
		return nil, fmt.Errorf("read audit history for contest %s: %w", params.ContestID, err)
	}

	result := &ContestEventList{Events: make([]ContestEvent, 0, len(rows))}
	for _, row := range rows {
		result.TotalSize = int(row.TotalSize)
		if !row.ID.Valid {
			continue
		}
		event := ContestEvent{
			ID:         row.ID.Bytes,
			OccurredAt: row.CreatedAt.Time,
			Action:     row.Action.String,
			Actor:      User{ID: row.ActorID.Bytes, DisplayName: postgres.TextPointer(row.ActorDisplayName)},
			LogID:      postgres.UUIDPointer(row.LogID),
			Reason:     postgres.TextPointer(row.Reason),
		}
		if row.Registration != nil {
			if err := json.Unmarshal(row.Registration, &event.Registration); err != nil {
				return nil, fmt.Errorf("decode registration change for audit event %s: %w", event.ID, err)
			}
		}
		if row.Correction != nil {
			if err := json.Unmarshal(row.Correction, &event.Correction); err != nil {
				return nil, fmt.Errorf("decode correction change for audit event %s: %w", event.ID, err)
			}
		}
		if row.SubjectID.Valid {
			event.Subject = &User{ID: row.SubjectID.Bytes, DisplayName: postgres.TextPointer(row.SubjectDisplayName)}
		}
		result.Events = append(result.Events, event)
	}
	return result, nil
}
