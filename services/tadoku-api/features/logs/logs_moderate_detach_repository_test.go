package logs_test

import (
	"errors"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

func TestModerateDetachSoftDeletedLog(t *testing.T) {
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

	logID := uuid.MustParse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1")
	contestID := uuid.MustParse("cccccccc-cccc-4ccc-8ccc-ccccccccccc1")
	deletedAt := time.Date(2026, 9, 2, 12, 0, 0, 0, time.UTC)

	_, err = db.Pool.Exec(tenantCtx, `
		insert into users (tenant, id, display_name)
		values ('tadoku/prod', '11111111-1111-4111-8111-111111111111', 'Reader');
		insert into contests (
			tenant, id, owner_user_id, owner_user_display_name, "private", contest_start, contest_end,
			registration_end, title, activity_type_id_allow_list, official, created_at, updated_at
		)
		values (
			'tadoku/prod', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
			'99999999-9999-4999-8999-999999999999', 'Owner', false,
			'2026-09-01', '2026-09-30', '2026-09-15', 'Ongoing', '{2}', false,
			'2026-08-01', '2026-08-01'
		);
		insert into contest_registrations (tenant, id, contest_id, user_id, language_codes)
		values (
			'tadoku/prod', 'eeeeeeee-eeee-4eee-8eee-eeeeeeeeeee1', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1',
			'11111111-1111-4111-8111-111111111111', '{jpn}'
		);
		insert into logs (
			tenant, id, user_id, language_code, log_activity_id, duration_seconds, computed_score,
			eligible_official_leaderboard, created_at, updated_at
		)
		values (
			'tadoku/prod', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1', '11111111-1111-4111-8111-111111111111',
			'jpn', 2, 600, 4, false, '2026-09-01 12:00', '2026-09-01 12:00'
		);
		insert into contest_logs (
			tenant, contest_id, log_id, duration_seconds, computed_score,
			user_id, language_code, log_activity_id, log_created_at
		)
		values (
			'tadoku/prod', 'cccccccc-cccc-4ccc-8ccc-ccccccccccc1', 'aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1',
			600, 4, '11111111-1111-4111-8111-111111111111', 'jpn', 2, '2026-09-01 12:00'
		)`)
	if err != nil {
		t.Fatal(err)
	}

	repository := logs.NewLogsRepository(db.Pool)
	if err := repository.SoftDelete(tenantCtx, logID, deletedAt); err != nil {
		t.Fatal(err)
	}
	earliestUnfinished := time.Date(2026, 9, 2, 0, 0, 0, 0, time.UTC)
	if err := repository.MarkOngoingContestLogsDeleted(tenantCtx, logID, earliestUnfinished); err != nil {
		t.Fatal(err)
	}

	service := logs.NewService(repository)
	if _, err := service.ModerateDetach(tenantCtx, logID, contestID, deletedAt); !errors.Is(err, logs.ErrLogNotFound) {
		t.Errorf("moderate detach soft-deleted log error=%v, want not found", err)
	}

	var contestLogCount int
	var logDeletedAt time.Time
	err = db.Pool.QueryRow(tenantCtx, `
		select count(*), min(log_deleted_at)
		from contest_logs
		where log_id = $1
		  and contest_id = $2`, logID, contestID).Scan(&contestLogCount, &logDeletedAt)
	if err != nil {
		t.Fatal(err)
	}
	if contestLogCount != 1 {
		t.Errorf("contest_logs count=%d, want 1 after refused detach", contestLogCount)
	}
	if !logDeletedAt.Equal(deletedAt) {
		t.Errorf("contest_logs.log_deleted_at=%v, want %v", logDeletedAt, deletedAt)
	}
}
