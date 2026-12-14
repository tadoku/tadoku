package leaderboard

import (
	"cmp"
	"context"
	"errors"
	"fmt"
	"slices"
	"strconv"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/leaderboard"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type Repository struct{ db *pgxpool.Pool }

func NewRepository(db *pgxpool.Pool) *Repository { return &Repository{db: db} }

func (r *Repository) queries(ctx context.Context) (*queries.Queries, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}
	return queries.New(executor), nil
}

// boardVersion is 0 for a board that no write has changed yet.
func (r *Repository) boardVersion(ctx context.Context, b board) (int64, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return 0, err
	}
	version, err := q.BoardVersion(ctx, string(b))
	if err != nil {
		return 0, fmt.Errorf("read leaderboard version %s: %w", b, err)
	}
	return version, nil
}

// contestEnd reports found as false for a deleted contest or one whose organizer no longer exists.
func (r *Repository) contestEnd(ctx context.Context, id uuid.UUID) (end time.Time, found bool, err error) {
	q, err := r.queries(ctx)
	if err != nil {
		return time.Time{}, false, err
	}
	date, err := q.ContestBoard(ctx, postgres.UUID(id))
	if errors.Is(err, pgx.ErrNoRows) {
		return time.Time{}, false, nil
	}
	if err != nil {
		return time.Time{}, false, fmt.Errorf("check contest: %w", err)
	}
	return date.Time, true, nil
}

func (r *Repository) contestScores(ctx context.Context, contestID uuid.UUID) ([]score, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.ContestLeaderboard(ctx, postgres.UUID(contestID))
	if err != nil {
		return nil, fmt.Errorf("fetch contest leaderboard: %w", err)
	}
	return scores(rows, func(row queries.ContestLeaderboardRow) (pgtype.UUID, float32) { return row.UserID, row.Score }), nil
}

func (r *Repository) filteredContestScores(ctx context.Context, contestID uuid.UUID, f filter) ([]score, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.FilteredContestLeaderboard(ctx, queries.FilteredContestLeaderboardParams{
		ContestID:     postgres.UUID(contestID),
		LanguageCodes: f.languageCodes,
		ActivityIds:   f.activityIDs,
		Tags:          f.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("fetch filtered contest leaderboard: %w", err)
	}
	return scores(rows, func(row queries.FilteredContestLeaderboardRow) (pgtype.UUID, float32) {
		return row.UserID, row.Score
	}), nil
}

func (r *Repository) contestFacets(ctx context.Context, contestID uuid.UUID, f filter) (*Facets, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.ContestLeaderboardFacets(ctx, queries.ContestLeaderboardFacetsParams{
		ContestID:     postgres.UUID(contestID),
		LanguageCodes: f.languageCodes,
		ActivityIds:   f.activityIDs,
		Tags:          f.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("fetch contest leaderboard facets: %w", err)
	}
	return facets(rows, func(row queries.ContestLeaderboardFacetsRow) facetRow { return facetRow(row) })
}

func (r *Repository) yearlyScores(ctx context.Context, year int16) ([]score, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.YearlyLeaderboard(ctx, year)
	if err != nil {
		return nil, fmt.Errorf("fetch yearly leaderboard: %w", err)
	}
	return scores(rows, func(row queries.YearlyLeaderboardRow) (pgtype.UUID, float32) { return row.UserID, row.Score }), nil
}

func (r *Repository) filteredYearlyScores(ctx context.Context, year int16, f filter) ([]score, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.FilteredYearlyLeaderboard(ctx, queries.FilteredYearlyLeaderboardParams{
		Year:          year,
		LanguageCodes: f.languageCodes,
		ActivityIds:   f.activityIDs,
		Tags:          f.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("fetch filtered yearly leaderboard: %w", err)
	}
	return scores(rows, func(row queries.FilteredYearlyLeaderboardRow) (pgtype.UUID, float32) {
		return row.UserID, row.Score
	}), nil
}

func (r *Repository) yearlyFacets(ctx context.Context, year int16, f filter) (*Facets, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.YearlyLeaderboardFacets(ctx, queries.YearlyLeaderboardFacetsParams{
		Year:          year,
		LanguageCodes: f.languageCodes,
		ActivityIds:   f.activityIDs,
		Tags:          f.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("fetch yearly leaderboard facets: %w", err)
	}
	return facets(rows, func(row queries.YearlyLeaderboardFacetsRow) facetRow { return facetRow(row) })
}

func (r *Repository) globalScores(ctx context.Context) ([]score, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.GlobalLeaderboard(ctx)
	if err != nil {
		return nil, fmt.Errorf("fetch global leaderboard: %w", err)
	}
	return scores(rows, func(row queries.GlobalLeaderboardRow) (pgtype.UUID, float32) { return row.UserID, row.Score }), nil
}

func (r *Repository) filteredGlobalScores(ctx context.Context, f filter) ([]score, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.FilteredGlobalLeaderboard(ctx, queries.FilteredGlobalLeaderboardParams{
		LanguageCodes: f.languageCodes,
		ActivityIds:   f.activityIDs,
		Tags:          f.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("fetch filtered global leaderboard: %w", err)
	}
	return scores(rows, func(row queries.FilteredGlobalLeaderboardRow) (pgtype.UUID, float32) {
		return row.UserID, row.Score
	}), nil
}

func (r *Repository) globalFacets(ctx context.Context, f filter) (*Facets, error) {
	q, err := r.queries(ctx)
	if err != nil {
		return nil, err
	}
	rows, err := q.GlobalLeaderboardFacets(ctx, queries.GlobalLeaderboardFacetsParams{
		LanguageCodes: f.languageCodes,
		ActivityIds:   f.activityIDs,
		Tags:          f.tags,
	})
	if err != nil {
		return nil, fmt.Errorf("fetch global leaderboard facets: %w", err)
	}
	return facets(rows, func(row queries.GlobalLeaderboardFacetsRow) facetRow { return facetRow(row) })
}

func scores[Row any](rows []Row, read func(Row) (pgtype.UUID, float32)) []score {
	result := make([]score, len(rows))
	for i, row := range rows {
		userID, value := read(row)
		result[i] = score{userID: uuid.UUID(userID.Bytes), value: float64(value)}
	}
	return result
}

type facetRow struct {
	Facet        string
	Value        string
	Participants int32
}

// facets orders each list by participants descending, then by value.
func facets[Row any](rows []Row, read func(Row) facetRow) (*Facets, error) {
	result := &Facets{Languages: []LanguageFacet{}, Activities: []ActivityFacet{}, Tags: []TagFacet{}}
	for _, raw := range rows {
		row := read(raw)
		participants := int(row.Participants)

		switch row.Facet {
		case "language":
			result.Languages = append(result.Languages, LanguageFacet{Code: row.Value, Participants: participants})
		case "activity":
			id, err := strconv.ParseInt(row.Value, 10, 32)
			if err != nil {
				return nil, fmt.Errorf("read activity facet %q: %w", row.Value, err)
			}
			result.Activities = append(result.Activities, ActivityFacet{ID: int32(id), Participants: participants})
		case "tag":
			result.Tags = append(result.Tags, TagFacet{Tag: row.Value, Participants: participants})
		default:
			return nil, fmt.Errorf("read leaderboard facet: unknown facet %q", row.Facet)
		}
	}

	slices.SortFunc(result.Languages, func(a, b LanguageFacet) int {
		return cmp.Or(cmp.Compare(b.Participants, a.Participants), cmp.Compare(a.Code, b.Code))
	})
	slices.SortFunc(result.Activities, func(a, b ActivityFacet) int {
		return cmp.Or(cmp.Compare(b.Participants, a.Participants), cmp.Compare(a.ID, b.ID))
	})
	slices.SortFunc(result.Tags, func(a, b TagFacet) int {
		return cmp.Or(cmp.Compare(b.Participants, a.Participants), cmp.Compare(a.Tag, b.Tag))
	})
	return result, nil
}
