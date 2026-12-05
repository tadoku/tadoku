package audit

import (
	"encoding/json"
	"reflect"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

func TestRepositoryPersistsAudit(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())

	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	subject := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	event := Event{
		ActorID: uuid.MustParse("22222222-2222-4222-8222-222222222222"),
		Subject: &subject,
		Action:  "ban_user",
		Metadata: map[string]any{
			"target_user_id": "33333333-3333-4333-8333-333333333333",
			"new_role":       "banned",
		},
		Description: "repeated abuse",
		recordedAt:  time.Date(2026, 9, 19, 12, 34, 56, 0, time.UTC),
	}
	repository := NewRepository(db.Pool)
	err = postgres.RunInTransaction(tenantCtx, db.Pool, func(ctx postgres.TxContext) error {
		return repository.Create(ctx, event)
	})
	if err != nil {
		t.Fatal(err)
	}

	var (
		actorID     uuid.UUID
		targetID    uuid.UUID
		action      string
		metadataRaw []byte
		description string
		recordedAt  time.Time
	)
	err = db.Pool.QueryRow(tenantCtx, `
		select user_id, target_user_id, action, metadata, description, created_at
		from moderation_audit_log
	`).Scan(&actorID, &targetID, &action, &metadataRaw, &description, &recordedAt)
	if err != nil {
		t.Fatal(err)
	}

	var metadata map[string]any
	if err := json.Unmarshal(metadataRaw, &metadata); err != nil {
		t.Fatal(err)
	}

	if actorID != event.ActorID {
		t.Errorf("actor ID = %s, want %s", actorID, event.ActorID)
	}
	if targetID != subject {
		t.Errorf("target user ID = %s, want %s", targetID, subject)
	}
	if action != event.Action {
		t.Errorf("action = %q, want %q", action, event.Action)
	}
	wantMetadata := map[string]any{"target_user_id": subject.String(), "new_role": "banned"}
	if !reflect.DeepEqual(metadata, wantMetadata) {
		t.Errorf("metadata = %v, want %v", metadata, wantMetadata)
	}
	if description != event.Description {
		t.Errorf("description = %q, want %q", description, event.Description)
	}
	if !recordedAt.Equal(event.recordedAt) {
		t.Errorf("recorded at = %s, want %s", recordedAt, event.recordedAt)
	}
}
