package logs

import (
	"context"
	"errors"
	"fmt"
	"slices"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/deleteduser"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/logscore"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/logs"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type LogsRepository struct{ db *pgxpool.Pool }

func NewLogsRepository(db *pgxpool.Pool) *LogsRepository { return &LogsRepository{db: db} }

func (r *LogsRepository) LockLog(ctx context.Context, id uuid.UUID) (lockedLog, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return lockedLog{}, err
	}
	row, err := queries.New(executor).LockLogForMutation(ctx, postgres.UUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return lockedLog{}, ErrLogNotFound
	}
	if err != nil {
		return lockedLog{}, fmt.Errorf("lock log: %w", err)
	}
	return lockedLog{UserID: row.UserID.Bytes, Frozen: row.FrozenAt.Valid}, nil
}

func (r *LogsRepository) CreateLog(ctx context.Context, mutation logMutation) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	p := trackingParams(mutation.Tracking)
	params := queries.CreateLogParams{
		ID:                          postgres.UUID(mutation.ID),
		UserID:                      postgres.UUID(mutation.UserID),
		LanguageCode:                mutation.LanguageCode,
		ActivityID:                  int16(mutation.ActivityID),
		UnitKey:                     p.unitKey,
		Amount:                      p.amount,
		Modifier:                    p.modifier,
		DurationSeconds:             p.duration,
		ComputedScore:               pgtype.Float4{Float32: mutation.Tracking.Score, Valid: true},
		ScoreRuleSetID:              p.ruleSetID,
		ScoreRuleIds:                p.ruleIDs,
		ScoreRates:                  p.rates,
		ScoreSource:                 p.source,
		EligibleOfficialLeaderboard: mutation.EligibleOfficialLeaderboard,
		Description:                 postgres.NullableText(mutation.Description),
		CreatedAt:                   postgres.Timestamp(mutation.Now),
		UpdatedAt:                   postgres.Timestamp(mutation.Now),
		AppID:                       postgres.NullableUUID(mutation.AppID),
		Tags:                        sortedTags(mutation.Tags),
	}
	if mutation.Idempotency != nil {
		params.IdempotencyKey = postgres.UUID(mutation.Idempotency.key)
		params.IdempotencyFingerprint = mutation.Idempotency.fingerprint
	}
	return queries.New(executor).CreateLog(ctx, params)
}

// FindCreatedLog reports whether userID has a live log created with idempotencyKey.
func (r *LogsRepository) FindCreatedLog(
	ctx context.Context,
	userID uuid.UUID,
	idempotencyKey uuid.UUID,
) (createdLog, bool, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return createdLog{}, false, err
	}
	row, err := queries.New(executor).FindLogCreatedWithIdempotencyKey(
		ctx,
		queries.FindLogCreatedWithIdempotencyKeyParams{
			UserID:         postgres.UUID(userID),
			IdempotencyKey: postgres.UUID(idempotencyKey),
		},
	)
	if errors.Is(err, pgx.ErrNoRows) {
		return createdLog{}, false, nil
	}
	if err != nil {
		return createdLog{}, false, fmt.Errorf("find created log: %w", err)
	}
	return createdLog{
		ID:          row.ID.Bytes,
		CreatedAt:   row.CreatedAt.Time,
		Fingerprint: row.IdempotencyFingerprint,
	}, true, nil
}

func (r *LogsRepository) ReleaseLogIdempotencyKey(ctx context.Context, id uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	return queries.New(executor).ReleaseLogIdempotencyKey(ctx, postgres.UUID(id))
}

// CreateContestLog inserts the contest row with copies of the log's owner, language, activity and tags. It fails when
// the log is missing, since the row is selected from the log and would otherwise insert nothing.
func (r *LogsRepository) CreateContestLog(ctx context.Context, logID uuid.UUID, tracking logscore.ContestTracking) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	p := trackingParams(tracking.Tracking)
	created, err := queries.New(executor).CreateContestLog(ctx, queries.CreateContestLogParams{
		RegistrationID:  postgres.UUID(tracking.RegistrationID),
		LogID:           postgres.UUID(logID),
		UnitKey:         p.unitKey,
		Amount:          p.amount,
		Modifier:        p.modifier,
		DurationSeconds: p.duration,
		ComputedScore:   pgtype.Float4{Float32: tracking.Tracking.Score, Valid: true},
		ScoreRuleSetID:  p.ruleSetID,
		ScoreRuleIds:    p.ruleIDs,
		ScoreRates:      p.rates,
		ScoreSource:     p.source,
	})
	if err != nil {
		return err
	}
	if created == 0 {
		return ErrLogNotFound
	}
	return nil
}

func (r *LogsRepository) InsertTag(ctx context.Context, logID, userID uuid.UUID, tag string) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	return queries.New(executor).InsertLogTag(ctx, queries.InsertLogTagParams{
		LogID:  postgres.UUID(logID),
		UserID: postgres.UUID(userID),
		Tag:    tag,
	})
}
func (r *LogsRepository) DeleteTags(ctx context.Context, logID uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	return queries.New(executor).DeleteLogTags(ctx, postgres.UUID(logID))
}

func (r *LogsRepository) UpdateLog(ctx context.Context, mutation logMutation) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	p := trackingParams(mutation.Tracking)
	return queries.New(executor).UpdateLog(ctx, queries.UpdateLogParams{
		LanguageCode:    mutation.LanguageCode,
		UnitKey:         p.unitKey,
		Amount:          p.amount,
		Modifier:        p.modifier,
		DurationSeconds: p.duration,
		ComputedScore:   pgtype.Float4{Float32: mutation.Tracking.Score, Valid: true},
		ScoreRuleSetID:  p.ruleSetID,
		ScoreRuleIds:    p.ruleIDs,
		ScoreRates:      p.rates,
		ScoreSource:     p.source,
		Description:     postgres.NullableText(mutation.Description),
		Tags:            sortedTags(mutation.Tags),
		UpdatedAt:       postgres.Timestamp(mutation.Now),
		LogID:           postgres.UUID(mutation.ID),
	})
}

// sortedTags returns the log's tags as logs.tags stores them: byte order, as collate "C" sorts, and an empty array
// rather than null.
func sortedTags(tags []string) []string {
	sorted := append([]string{}, tags...)
	slices.Sort(sorted)
	return sorted
}

func (r *LogsRepository) UpdateContestLog(
	ctx context.Context,
	logID uuid.UUID,
	tracking logscore.ContestTracking,
	earliestUnfinishedContestEnd time.Time,
) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	p := trackingParams(tracking.Tracking)
	return queries.New(executor).UpdateOngoingContestLog(ctx, queries.UpdateOngoingContestLogParams{
		UnitKey:                      p.unitKey,
		Amount:                       p.amount,
		Modifier:                     p.modifier,
		DurationSeconds:              p.duration,
		ComputedScore:                pgtype.Float4{Float32: tracking.Tracking.Score, Valid: true},
		ScoreRuleSetID:               p.ruleSetID,
		ScoreRuleIds:                 p.ruleIDs,
		ScoreRates:                   p.rates,
		ScoreSource:                  p.source,
		LogID:                        postgres.UUID(logID),
		ContestID:                    postgres.UUID(tracking.ContestID),
		EarliestUnfinishedContestEnd: pgtype.Date{Time: earliestUnfinishedContestEnd, Valid: true},
	})
}

func (r *LogsRepository) UpdateOngoingContestLogs(
	ctx context.Context,
	logID uuid.UUID,
	tracking logscore.Tracking,
	earliestUnfinishedContestEnd time.Time,
) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	p := trackingParams(tracking)
	return queries.New(executor).UpdateOngoingContestLogs(ctx, queries.UpdateOngoingContestLogsParams{
		UnitKey:                      p.unitKey,
		Amount:                       p.amount,
		Modifier:                     p.modifier,
		DurationSeconds:              p.duration,
		ComputedScore:                pgtype.Float4{Float32: tracking.Score, Valid: true},
		ScoreRuleSetID:               p.ruleSetID,
		ScoreRuleIds:                 p.ruleIDs,
		ScoreRates:                   p.rates,
		ScoreSource:                  p.source,
		LogID:                        postgres.UUID(logID),
		EarliestUnfinishedContestEnd: pgtype.Date{Time: earliestUnfinishedContestEnd, Valid: true},
	})
}

type logTrackingParams struct {
	unitKey   pgtype.Text
	amount    pgtype.Float4
	modifier  pgtype.Float4
	duration  pgtype.Int4
	ruleSetID pgtype.UUID
	ruleIDs   []pgtype.UUID
	rates     []float32
	source    pgtype.Text
}

func trackingParams(t logscore.Tracking) logTrackingParams {
	p := logTrackingParams{
		duration:  postgres.NullableInt4(t.DurationSeconds),
		source:    postgres.NullableNonEmptyText(&t.Source),
		ruleSetID: postgres.NullableUUID(t.RuleSetID),
	}
	if t.Amount != nil {
		p.unitKey = postgres.NullableNonEmptyText(&t.Amount.UnitKey)
		p.amount = pgtype.Float4{Float32: t.Amount.Value, Valid: true}
		p.modifier = pgtype.Float4{Float32: t.Amount.Modifier, Valid: true}
	}
	for _, rule := range t.Rules {
		p.ruleIDs = append(p.ruleIDs, postgres.UUID(rule.RuleID))
		p.rates = append(p.rates, rule.Rate)
	}
	return p
}

func (r *LogsRepository) DetachContest(ctx context.Context, logID, contestID uuid.UUID) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	return queries.New(executor).DetachContestLog(ctx, queries.DetachContestLogParams{
		LogID:     postgres.UUID(logID),
		ContestID: postgres.UUID(contestID),
	})
}

func (r *LogsRepository) AttachedContestOfficialFlags(
	ctx context.Context,
	logIDs []uuid.UUID,
) (map[uuid.UUID][]bool, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	ids := make([]pgtype.UUID, len(logIDs))
	for i, id := range logIDs {
		ids[i] = postgres.UUID(id)
	}
	rows, err := queries.New(executor).ListAttachedContestOfficialFlags(ctx, ids)
	if err != nil {
		return nil, err
	}

	flags := make(map[uuid.UUID][]bool, len(logIDs))
	for _, row := range rows {
		id := uuid.UUID(row.LogID.Bytes)
		flags[id] = append(flags[id], row.Official)
	}
	return flags, nil
}

func (r *LogsRepository) SetOfficialEligibility(
	ctx context.Context,
	eligibility map[uuid.UUID]bool,
	now time.Time,
) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	params := queries.SetLogOfficialEligibilityParams{UpdatedAt: postgres.Timestamp(now)}
	for id, eligible := range eligibility {
		params.LogIds = append(params.LogIds, postgres.UUID(id))
		params.Eligible = append(params.Eligible, eligible)
	}
	return queries.New(executor).SetLogOfficialEligibility(ctx, params)
}

func (r *LogsRepository) AttachedContests(ctx context.Context, logID uuid.UUID) ([]attachedContest, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListAttachedContests(ctx, postgres.UUID(logID))
	if err != nil {
		return nil, err
	}

	contests := make([]attachedContest, 0, len(rows))
	for _, row := range rows {
		contests = append(contests, attachedContest{ID: row.ContestID.Bytes, End: row.ContestEnd.Time})
	}
	return contests, nil
}

func (r *LogsRepository) SoftDelete(ctx context.Context, logID uuid.UUID, now time.Time) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	return queries.New(executor).SoftDeleteLog(ctx, queries.SoftDeleteLogParams{
		LogID:     postgres.UUID(logID),
		DeletedAt: postgres.Timestamp(now),
	})
}

// MarkOngoingContestLogsDeleted copies a soft-deleted log's deletion time to its contest_logs rows in contests that
// have not ended. Delete refuses once any attached contest has ended, so the bound only repeats that rule.
func (r *LogsRepository) MarkOngoingContestLogsDeleted(
	ctx context.Context,
	logID uuid.UUID,
	earliestUnfinishedContestEnd time.Time,
) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	return queries.New(executor).MarkOngoingContestLogsDeleted(ctx, queries.MarkOngoingContestLogsDeletedParams{
		LogID:                        postgres.UUID(logID),
		EarliestUnfinishedContestEnd: pgtype.Date{Time: earliestUnfinishedContestEnd, Valid: true},
	})
}

func (r *LogsRepository) AttachedRegistrations(
	ctx context.Context,
	logIDs []uuid.UUID,
) (map[uuid.UUID][]RegistrationReference, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	ids := make([]pgtype.UUID, 0, len(logIDs))
	result := make(map[uuid.UUID][]RegistrationReference, len(logIDs))
	for _, id := range logIDs {
		ids = append(ids, postgres.UUID(id))
		result[id] = []RegistrationReference{}
	}

	parameters := queries.FindAttachedContestRegistrationsForLogsParams{
		DeletedOrganizerName: deleteduser.OrganizerName,
		LogIds:               ids,
	}
	rows, err := queries.New(executor).FindAttachedContestRegistrationsForLogs(ctx, parameters)
	if err != nil {
		return nil, fmt.Errorf("find attached registrations: %w", err)
	}

	for _, row := range rows {
		logID := uuid.UUID(row.LogID.Bytes)
		result[logID] = append(result[logID], RegistrationReference{
			RegistrationID:       uuid.UUID(row.ID.Bytes),
			ContestID:            uuid.UUID(row.ContestID.Bytes),
			ContestEnd:           row.ContestEnd.Time,
			Title:                row.Title,
			OwnerUserDisplayName: row.OwnerUserDisplayName,
			Official:             row.Official,
			Score:                row.Score.Float32,
		})
	}
	return result, nil
}
