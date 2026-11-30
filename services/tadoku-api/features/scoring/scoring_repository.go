package scoring

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/activities"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/scoring"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

type ScoringRepository struct{ db *pgxpool.Pool }

func NewScoringRepository(db *pgxpool.Pool) *ScoringRepository { return &ScoringRepository{db: db} }

func (r *ScoringRepository) ListPlatformRuleSets(ctx context.Context) ([]RuleSet, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}

	rows, err := q.ListPlatformScoringRuleSets(ctx)
	if err != nil {
		return nil, fmt.Errorf("list platform scoring rule sets: %w", err)
	}
	return ruleSets(rows)
}

func (r *ScoringRepository) ListContestRuleSets(ctx context.Context, contestID uuid.UUID) ([]RuleSet, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}

	rows, err := q.ListContestScoringRuleSets(ctx, postgres.UUID(contestID))
	if err != nil {
		return nil, fmt.Errorf("list contest scoring rule sets: %w", err)
	}
	return ruleSets(rows)
}

func (r *ScoringRepository) FindActivePlatformRuleSet(ctx context.Context) (*RuleSet, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}

	row, err := q.FindActivePlatformScoringRuleSet(ctx)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrRuleSetNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find active platform scoring rule set: %w", err)
	}
	return ruleSet(queries.FindScoringRuleSetByIDRow(row))
}

func (r *ScoringRepository) FindContestActiveRuleSetID(ctx context.Context, contestID uuid.UUID) (*uuid.UUID, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}

	id, err := q.FindContestScoringRuleSetID(ctx, postgres.UUID(contestID))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrContestNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find contest scoring rule set: %w", err)
	}
	if !id.Valid {
		return nil, nil
	}
	value := uuid.UUID(id.Bytes)
	return &value, nil
}

func (r *ScoringRepository) FindRuleSetByID(ctx context.Context, id uuid.UUID) (*RuleSet, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}

	row, err := q.FindScoringRuleSetByID(ctx, postgres.UUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrRuleSetNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find scoring rule set: %w", err)
	}
	return ruleSet(row)
}

func (r *ScoringRepository) ListRules(ctx context.Context, ruleSetID uuid.UUID) ([]Rule, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}

	rows, err := q.ListScoringRulesForRuleSet(ctx, postgres.UUID(ruleSetID))
	if err != nil {
		return nil, fmt.Errorf("list scoring rules: %w", err)
	}
	rules := make([]Rule, len(rows))
	for i, row := range rows {
		rules[i] = Rule{
			ID:           row.ID.Bytes,
			Priority:     row.Priority,
			Stackable:    row.Stackable,
			ActivityID:   int32(row.ActivityID),
			UnitKey:      activities.CanonicalStoredUnitKey(int32(row.ActivityID), row.UnitKey.String),
			LanguageCode: row.LanguageCode.String,
			Tag:          row.Tag.String,
			Source:       Source(row.ScoreSource),
			Rate:         row.Rate,
		}
	}
	return rules, nil
}

func (r *ScoringRepository) NextPlatformDraftVersion(ctx context.Context) (int32, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return 0, err
	}

	return q.NextPlatformScoringRuleSetVersion(ctx)
}

func (r *ScoringRepository) NextContestDraftVersion(ctx context.Context, contestID uuid.UUID) (int32, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return 0, err
	}

	return q.NextContestScoringRuleSetVersion(ctx, postgres.UUID(contestID))
}

func (r *ScoringRepository) CreateDraft(ctx context.Context, draft RuleSet) (*RuleSet, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}

	params := queries.CreateScoringRuleSetParams{
		ID:        postgres.UUID(draft.ID),
		Scope:     scopePlatform,
		Version:   draft.Version,
		Status:    statusDraft,
		CreatedAt: postgres.Timestamp(draft.CreatedAt),
	}
	if contest, isContest := draft.Scope.(ContestScope); isContest {
		params.Scope = scopeContest
		params.ContestID = postgres.UUID(contest.ContestID)
		mode := string(modeReplace)
		if override, isOverride := contest.Configuration.(Override); isOverride {
			mode = string(modeOverride)
			params.FallbackRuleSetID = postgres.UUID(override.FallbackRuleSetID)
		}
		params.Mode = postgres.NullableNonEmptyText(&mode)
	}

	row, err := q.CreateScoringRuleSet(ctx, params)
	if postgres.IsUniqueViolation(err) {
		return nil, ErrRuleSetAlreadyExists
	}
	if err != nil {
		return nil, fmt.Errorf("create scoring rule set: %w", err)
	}
	return ruleSet(queries.FindScoringRuleSetByIDRow(row))
}

func (r *ScoringRepository) CreateRule(ctx context.Context, ruleSetID uuid.UUID, rule Rule) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	if err := q.CreateScoringRule(ctx, queries.CreateScoringRuleParams{
		ID:           postgres.UUID(rule.ID),
		RuleSetID:    postgres.UUID(ruleSetID),
		Priority:     rule.Priority,
		Stackable:    rule.Stackable,
		ActivityID:   int16(rule.ActivityID),
		UnitKey:      postgres.NullableNonEmptyText(&rule.UnitKey),
		LanguageCode: postgres.NullableNonEmptyText(&rule.LanguageCode),
		Tag:          postgres.NullableNonEmptyText(&rule.Tag),
		ScoreSource:  string(rule.Source),
		Rate:         rule.Rate,
	}); err != nil {
		return fmt.Errorf("create scoring rule: %w", err)
	}
	return nil
}

func (r *ScoringRepository) PublishRuleSet(ctx context.Context, id uuid.UUID, publishedAt time.Time) (*RuleSet, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}

	row, err := q.PublishScoringRuleSet(ctx, queries.PublishScoringRuleSetParams{
		ID:          postgres.UUID(id),
		PublishedAt: postgres.Timestamp(publishedAt),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrRuleSetNotDraft
	}
	if err != nil {
		return nil, fmt.Errorf("publish scoring rule set: %w", err)
	}
	return ruleSet(queries.FindScoringRuleSetByIDRow(row))
}

func (r *ScoringRepository) ActivatePlatformRuleSet(ctx context.Context, id uuid.UUID) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	if err := q.ActivatePlatformScoringRuleSet(ctx, postgres.UUID(id)); err != nil {
		return fmt.Errorf("activate platform scoring rule set: %w", err)
	}
	return nil
}

func (r *ScoringRepository) ActivateContestRuleSet(ctx context.Context, contestID, id uuid.UUID, updatedAt time.Time) error {
	q, err := r.queries(ctx)
	if err != nil {
		return err
	}

	updated, err := q.ActivateContestScoringRuleSet(ctx, queries.ActivateContestScoringRuleSetParams{
		RuleSetID: postgres.UUID(id),
		UpdatedAt: postgres.Timestamp(updatedAt),
		ContestID: postgres.UUID(contestID),
	})
	if err != nil {
		return fmt.Errorf("activate contest scoring rule set: %w", err)
	}
	if updated == 0 {
		return ErrContestNotFound
	}
	return nil
}

func (r *ScoringRepository) queries(ctx context.Context) (*queries.Queries, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	return queries.New(executor), nil
}

const (
	scopePlatform   = "platform"
	scopeContest    = "contest"
	statusDraft     = "draft"
	statusPublished = "published"
)

func ruleSets[T queries.ListPlatformScoringRuleSetsRow | queries.ListContestScoringRuleSetsRow](
	rows []T,
) ([]RuleSet, error) {
	result := make([]RuleSet, len(rows))
	for i, row := range rows {
		set, err := ruleSet(queries.FindScoringRuleSetByIDRow(row))
		if err != nil {
			return nil, err
		}
		result[i] = *set
	}
	return result, nil
}

func ruleSet(row queries.FindScoringRuleSetByIDRow) (*RuleSet, error) {
	scope, err := ruleSetScope(row)
	if err != nil {
		return nil, err
	}
	status, err := ruleSetStatus(row)
	if err != nil {
		return nil, err
	}

	return &RuleSet{
		ID:        row.ID.Bytes,
		Scope:     scope,
		Version:   row.Version,
		Status:    status,
		Rules:     []Rule{},
		CreatedAt: row.CreatedAt.Time,
	}, nil
}

func ruleSetScope(row queries.FindScoringRuleSetByIDRow) (Scope, error) {
	invalid := errx.NewInternalError(fmt.Sprintf("scoring rule set %s has an invalid scope", uuid.UUID(row.ID.Bytes)))
	if row.Scope == scopePlatform &&
		!row.ContestID.Valid &&
		!row.Mode.Valid &&
		!row.FallbackRuleSetID.Valid {
		return PlatformScope{}, nil
	}
	if row.Scope != scopeContest || !row.ContestID.Valid {
		return nil, invalid
	}

	configuration, err := NewContestDraftConfiguration(row.Mode.String, postgres.UUIDPointer(row.FallbackRuleSetID))
	if err != nil {
		return nil, invalid
	}
	return ContestScope{
		ContestID:     row.ContestID.Bytes,
		Configuration: configuration,
	}, nil
}

func ruleSetStatus(row queries.FindScoringRuleSetByIDRow) (Status, error) {
	switch {
	case row.Status == statusDraft && !row.PublishedAt.Valid:
		return Draft{}, nil
	case row.Status == statusPublished && row.PublishedAt.Valid:
		return Published{At: row.PublishedAt.Time}, nil
	}

	return nil, errx.NewInternalError(fmt.Sprintf("scoring rule set %s has an invalid status", uuid.UUID(row.ID.Bytes)))
}
