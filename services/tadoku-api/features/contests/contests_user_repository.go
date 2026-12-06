package contests

import (
	"context"
	"fmt"

	"github.com/google/uuid"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

func (r *ContestsRepository) ListUserParticipating(
	ctx context.Context,
	parameters UserContestsParameters,
) (*UserContestPage[ParticipatingContest], error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListUserContestsParticipating(ctx, queries.ListUserContestsParticipatingParams{
		UserID:    postgres.UUID(parameters.UserID),
		StartFrom: parameters.Page.Offset32(),
		PageSize:  int32(parameters.Page.Size()),
	})
	if err != nil {
		return nil, fmt.Errorf("list user participating contests: %w", err)
	}

	page := &UserContestPage[ParticipatingContest]{Contests: make([]ParticipatingContest, 0, len(rows))}
	for _, row := range rows {
		page.TotalSize = int(row.TotalSize)
		page.Counts = UserContestCounts{Participating: int(row.TotalSize), Organizing: int(row.OrganizingCount)}
		if !row.ID.Valid {
			continue
		}
		page.Contests = append(page.Contests, ParticipatingContest{
			ID:            uuid.UUID(row.ID.Bytes),
			Title:         row.Title.String,
			Official:      row.Official.Bool,
			Private:       row.Private.Bool,
			ContestStart:  row.ContestStart.Time,
			ContestEnd:    row.ContestEnd.Time,
			LanguageCodes: row.LanguageCodes,
		})
	}

	return page, nil
}

func (r *ContestsRepository) ListUserOrganizing(
	ctx context.Context,
	parameters UserContestsParameters,
) (*UserContestPage[OrganizedContest], error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListUserContestsOrganizing(ctx, queries.ListUserContestsOrganizingParams{
		UserID:    postgres.UUID(parameters.UserID),
		StartFrom: parameters.Page.Offset32(),
		PageSize:  int32(parameters.Page.Size()),
	})
	if err != nil {
		return nil, fmt.Errorf("list user organized contests: %w", err)
	}

	page := &UserContestPage[OrganizedContest]{Contests: make([]OrganizedContest, 0, len(rows))}
	for _, row := range rows {
		page.TotalSize = int(row.TotalSize)
		page.Counts = UserContestCounts{Participating: int(row.ParticipatingCount), Organizing: int(row.TotalSize)}
		if !row.ID.Valid {
			continue
		}
		page.Contests = append(page.Contests, OrganizedContest{
			ID:              uuid.UUID(row.ID.Bytes),
			Title:           row.Title.String,
			Official:        row.Official.Bool,
			Private:         row.Private.Bool,
			ContestStart:    row.ContestStart.Time,
			ContestEnd:      row.ContestEnd.Time,
			RegisteredCount: int(row.RegisteredCount),
		})
	}

	return page, nil
}
