package contests

import (
	"context"
	"errors"
	"fmt"
	"time"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5"
	"github.com/jackc/pgx/v5/pgtype"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/deleteduser"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/contests"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type ContestsRepository struct {
	db *pgxpool.Pool
}

func NewContestsRepository(db *pgxpool.Pool) *ContestsRepository {
	return &ContestsRepository{db: db}
}

func (r *ContestsRepository) CountContestsCreatedByUserForYear(ctx context.Context, userID uuid.UUID, year int32) (int64, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return 0, err
	}

	count, err := queries.New(executor).CountContestsCreatedByUserForYear(ctx, queries.CountContestsCreatedByUserForYearParams{
		OwnerUserID: postgres.UUID(userID),
		Year:        year,
	})
	if err != nil {
		return 0, fmt.Errorf("count contests created by user for year: %w", err)
	}
	return count, nil
}

func (r *ContestsRepository) FindRegistrationForUser(ctx context.Context, userID, contestID uuid.UUID) (*Registration, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FindContestRegistrationForUser(ctx, queries.FindContestRegistrationForUserParams{
		UserID:    postgres.UUID(userID),
		ContestID: postgres.UUID(contestID),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrRegistrationNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find contest registration: %w", err)
	}

	return &Registration{
		ID:              uuid.UUID(row.ID.Bytes),
		ContestID:       uuid.UUID(row.ContestID.Bytes),
		UserID:          uuid.UUID(row.UserID.Bytes),
		UserDisplayName: row.UserDisplayName,
		LanguageCodes:   row.LanguageCodes,
		CreatedAt:       row.CreatedAt.Time,
		UpdatedAt:       row.UpdatedAt.Time,
	}, nil
}

func (r *ContestsRepository) FindRegistrationWithContestForUser(ctx context.Context, userID, contestID uuid.UUID) (*Registration, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FindContestRegistrationWithContestForUser(ctx, queries.FindContestRegistrationWithContestForUserParams{
		DeletedOrganizerName: deleteduser.OrganizerName,
		UserID:               postgres.UUID(userID),
		ContestID:            postgres.UUID(contestID),
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrRegistrationNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find contest registration with contest: %w", err)
	}

	return &Registration{
		ID:              uuid.UUID(row.ID.Bytes),
		ContestID:       uuid.UUID(row.ContestID.Bytes),
		UserID:          uuid.UUID(row.UserID.Bytes),
		UserDisplayName: row.UserDisplayName,
		LanguageCodes:   row.LanguageCodes,
		CreatedAt:       row.CreatedAt.Time,
		UpdatedAt:       row.UpdatedAt.Time,
		Contest: &ContestView{
			ID:                   uuid.UUID(row.ContestID.Bytes),
			ContestStart:         row.ContestStart.Time,
			ContestEnd:           row.ContestEnd.Time,
			RegistrationEnd:      row.RegistrationEnd.Time,
			Title:                row.Title,
			Description:          postgres.TextPointer(row.Description),
			OwnerUserID:          uuid.UUID(row.OwnerUserID.Bytes),
			OwnerUserDisplayName: row.OwnerUserDisplayName,
			Private:              row.Private,
			Official:             row.Official,
			AllowedLanguages:     unnamedLanguages(row.LanguageCodeAllowList),
			allowedActivityIDs:   row.ActivityTypeIDAllowList,
		},
	}, nil
}

func (r *ContestsRepository) ListOngoingRegistrations(
	ctx context.Context,
	userID uuid.UUID,
	latestStartedContestStart, earliestUnfinishedContestEnd time.Time,
) ([]Registration, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListOngoingContestRegistrations(ctx, queries.ListOngoingContestRegistrationsParams{
		DeletedOrganizerName:         deleteduser.OrganizerName,
		UserID:                       postgres.UUID(userID),
		LatestStartedContestStart:    pgtype.Date{Time: latestStartedContestStart, Valid: true},
		EarliestUnfinishedContestEnd: pgtype.Date{Time: earliestUnfinishedContestEnd, Valid: true},
	})
	if err != nil {
		return nil, fmt.Errorf("list ongoing contest registrations: %w", err)
	}

	result := make([]Registration, 0, len(rows))
	for _, row := range rows {
		result = append(result, registrationFromRow(row))
	}

	return result, nil
}

func (r *ContestsRepository) ListYearlyRegistrations(
	ctx context.Context,
	parameters YearlyRegistrationsParameters,
) ([]Registration, int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, 0, err
	}

	rows, err := queries.New(executor).ListYearlyContestRegistrations(ctx, queries.ListYearlyContestRegistrationsParams{
		DeletedOrganizerName: deleteduser.OrganizerName,
		UserID:               postgres.UUID(parameters.UserID),
		Year:                 int32(parameters.Year),
		IncludePrivate:       parameters.includePrivate,
		StartFrom:            parameters.Page.Offset32(),
		PageSize:             int32(parameters.Page.Size()),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list yearly contest registrations: %w", err)
	}

	result := make([]Registration, 0, len(rows))
	var total int
	for _, row := range rows {
		total = int(row.TotalSize)
		if !row.ID.Valid {
			continue
		}
		result = append(result, registrationFromRow(queries.ListOngoingContestRegistrationsRow{
			ID:                      row.ID,
			ContestID:               row.ContestID,
			UserID:                  row.UserID,
			LanguageCodes:           row.LanguageCodes,
			UserDisplayName:         row.UserDisplayName.String,
			LanguageCodeAllowList:   row.LanguageCodeAllowList,
			ActivityTypeIDAllowList: row.ActivityTypeIDAllowList,
			RegistrationEnd:         row.RegistrationEnd,
			ContestStart:            row.ContestStart,
			ContestEnd:              row.ContestEnd,
			Private:                 row.Private.Bool,
			Official:                row.Official.Bool,
			Title:                   row.Title.String,
			Description:             row.Description,
			OwnerUserID:             row.OwnerUserID,
			OwnerUserDisplayName:    row.OwnerUserDisplayName.String,
		}))
	}

	return result, total, nil
}

func (r *ContestsRepository) ListMyRegistrations(
	ctx context.Context,
	userID uuid.UUID,
	parameters MyRegistrationsParameters,
) ([]Registration, int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, 0, err
	}

	rows, err := queries.New(executor).ListMyContestRegistrations(ctx, queries.ListMyContestRegistrationsParams{
		DeletedOrganizerName: deleteduser.OrganizerName,
		UserID:               postgres.UUID(userID),
		StartFrom:            parameters.Page.Offset32(),
		PageSize:             int32(parameters.Page.Size()),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list my contest registrations: %w", err)
	}

	result := make([]Registration, 0, len(rows))
	var total int
	for _, row := range rows {
		total = int(row.TotalSize)
		if !row.ID.Valid {
			continue
		}
		result = append(result, registrationFromRow(queries.ListOngoingContestRegistrationsRow{
			ID:                      row.ID,
			ContestID:               row.ContestID,
			UserID:                  row.UserID,
			LanguageCodes:           row.LanguageCodes,
			UserDisplayName:         row.UserDisplayName.String,
			LanguageCodeAllowList:   row.LanguageCodeAllowList,
			ActivityTypeIDAllowList: row.ActivityTypeIDAllowList,
			RegistrationEnd:         row.RegistrationEnd,
			ContestStart:            row.ContestStart,
			ContestEnd:              row.ContestEnd,
			Private:                 row.Private.Bool,
			Official:                row.Official.Bool,
			Title:                   row.Title.String,
			Description:             row.Description,
			OwnerUserID:             row.OwnerUserID,
			OwnerUserDisplayName:    row.OwnerUserDisplayName.String,
		}))
	}

	return result, total, nil
}

func (r *ContestsRepository) PreviewRegistrationWithdrawals(
	ctx context.Context,
	existing *Registration,
	proposed, removed []string,
) (RegistrationImpact, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return RegistrationImpact{}, err
	}
	params := queries.PreviewRegistrationWithdrawalsParams{
		ContestID:         postgres.UUID(existing.ContestID),
		UserID:            postgres.UUID(existing.UserID),
		RegistrationID:    postgres.UUID(existing.ID),
		CurrentLanguages:  existing.LanguageCodes,
		ProposedLanguages: proposed,
		LanguageCodes:     removed,
	}
	row, err := queries.New(executor).PreviewRegistrationWithdrawals(ctx, params)
	if err != nil {
		return RegistrationImpact{}, err
	}
	return RegistrationImpact{RemovedLogCount: int(row.LogCount), RemovedScore: row.Score, Revision: row.Revision}, nil
}

func (r *ContestsRepository) DetachContestLogsForLanguages(
	ctx context.Context,
	userID uuid.UUID,
	contestID uuid.UUID,
	languageCodes []string,
) ([]uuid.UUID, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	ids, err := queries.New(executor).DetachContestLogsForLanguages(ctx, queries.DetachContestLogsForLanguagesParams{
		ContestID:     postgres.UUID(contestID),
		UserID:        postgres.UUID(userID),
		LanguageCodes: languageCodes,
	})
	if err != nil {
		return nil, fmt.Errorf("detach contest logs for languages: %w", err)
	}

	return postgres.UUIDs(ids), nil
}

func (r *ContestsRepository) UpsertRegistration(ctx context.Context, registration Registration) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	err = queries.New(executor).UpsertContestRegistration(ctx, queries.UpsertContestRegistrationParams{
		ID:            postgres.UUID(registration.ID),
		ContestID:     postgres.UUID(registration.ContestID),
		UserID:        postgres.UUID(registration.UserID),
		LanguageCodes: registration.LanguageCodes,
		CreatedAt:     postgres.Timestamp(registration.CreatedAt),
		UpdatedAt:     postgres.Timestamp(registration.UpdatedAt),
	})
	if err != nil {
		return fmt.Errorf("upsert contest registration: %w", err)
	}

	return nil
}

func (r *ContestsRepository) CreateContest(ctx context.Context, contest Contest) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}
	err = queries.New(executor).CreateContest(ctx, queries.CreateContestParams{
		ID:                      postgres.UUID(contest.ID),
		OwnerUserID:             postgres.UUID(contest.OwnerUserID),
		OwnerUserDisplayName:    "",
		Official:                contest.Official,
		Private:                 contest.Private,
		ContestStart:            pgtype.Date{Time: contest.ContestStart, Valid: true},
		ContestEnd:              pgtype.Date{Time: contest.ContestEnd, Valid: true},
		RegistrationEnd:         pgtype.Date{Time: contest.RegistrationEnd, Valid: true},
		Title:                   contest.Title,
		Description:             postgres.NullableText(contest.Description),
		LanguageCodeAllowList:   contest.LanguageCodeAllowList,
		ActivityTypeIDAllowList: contest.ActivityTypeIDAllowList,
		CreatedAt:               postgres.Timestamp(contest.CreatedAt),
		UpdatedAt:               postgres.Timestamp(contest.UpdatedAt),
	})
	if err != nil {
		return fmt.Errorf("create contest: %w", err)
	}
	return nil
}

func (r *ContestsRepository) ListContests(
	ctx context.Context,
	parameters ListParameters,
	visibility listVisibility,
) ([]Contest, int, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, 0, err
	}

	includePrivate := false
	privateOwnerID := pgtype.UUID{}
	switch visibility := visibility.(type) {
	case allContests:
		includePrivate = true
	case publicAndOwnContests:
		privateOwnerID = postgres.UUID(visibility.ownerID)
	}

	rows, err := queries.New(executor).ListContests(ctx, queries.ListContestsParams{
		IncludeDeleted:       parameters.IncludeDeleted,
		UserID:               postgres.NullableUUID(parameters.UserID),
		Official:             parameters.Official,
		StartsAfter:          postgres.NullableDate(parameters.startsAfter),
		DeletedOrganizerName: deleteduser.OrganizerName,
		IncludePrivate:       includePrivate,
		PrivateOwnerID:       privateOwnerID,
		StartFrom:            parameters.Page.Offset32(),
		PageSize:             int32(parameters.Page.Size()),
	})
	if err != nil {
		return nil, 0, fmt.Errorf("list contests: %w", err)
	}

	result := make([]Contest, 0, len(rows))
	var total int
	for _, row := range rows {
		total = int(row.TotalSize)
		if !row.ID.Valid {
			continue
		}
		result = append(result, Contest{
			ID:                      uuid.UUID(row.ID.Bytes),
			ContestStart:            row.ContestStart.Time,
			ContestEnd:              row.ContestEnd.Time,
			RegistrationEnd:         row.RegistrationEnd.Time,
			Title:                   row.Title.String,
			Description:             postgres.TextPointer(row.Description),
			OwnerUserID:             uuid.UUID(row.OwnerUserID.Bytes),
			OwnerUserDisplayName:    row.OwnerUserDisplayName.String,
			Official:                row.Official.Bool,
			Private:                 row.Private.Bool,
			LanguageCodeAllowList:   row.LanguageCodeAllowList,
			ActivityTypeIDAllowList: row.ActivityTypeIDAllowList,
			CreatedAt:               row.CreatedAt.Time,
			UpdatedAt:               row.UpdatedAt.Time,
			Deleted:                 row.DeletedAt.Valid,
		})
	}
	return result, total, nil
}

func (r *ContestsRepository) FindContestByID(ctx context.Context, parameters findParameters) (*Contest, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FindContestByID(ctx, queries.FindContestByIDParams{
		DeletedOrganizerName: deleteduser.OrganizerName,
		ID:                   postgres.UUID(parameters.ID),
		IncludeDeleted:       parameters.includeDeleted,
	})
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrContestNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find contest by ID: %w", err)
	}

	result := contestFromRow(row)
	return &result, nil
}

func (r *ContestsRepository) FindLatestOfficialContest(ctx context.Context) (*Contest, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FindLatestOfficialContest(ctx, deleteduser.OrganizerName)
	if errors.Is(err, pgx.ErrNoRows) {
		return nil, ErrContestNotFound
	}
	if err != nil {
		return nil, fmt.Errorf("find latest official contest: %w", err)
	}

	result := contestFromRow(queries.FindContestByIDRow(row))
	return &result, nil
}

func (r *ContestsRepository) FetchContestSummary(ctx context.Context, contestID uuid.UUID) (*ContestSummary, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	row, err := queries.New(executor).FetchContestSummary(ctx, postgres.UUID(contestID))
	if err != nil {
		return nil, fmt.Errorf("fetch contest summary: %w", err)
	}

	return &ContestSummary{
		ParticipantCount: int(row.ParticipantCount),
		LanguageCount:    int(row.LanguageCount),
		TotalScore:       row.TotalScore,
	}, nil
}

func registrationFromRow(row queries.ListOngoingContestRegistrationsRow) Registration {
	return Registration{
		ID:              uuid.UUID(row.ID.Bytes),
		ContestID:       uuid.UUID(row.ContestID.Bytes),
		UserID:          uuid.UUID(row.UserID.Bytes),
		UserDisplayName: row.UserDisplayName,
		LanguageCodes:   row.LanguageCodes,
		Contest: &ContestView{
			ID:                   uuid.UUID(row.ContestID.Bytes),
			Deleted:              row.DeletedAt.Valid,
			ContestStart:         row.ContestStart.Time,
			ContestEnd:           row.ContestEnd.Time,
			RegistrationEnd:      row.RegistrationEnd.Time,
			Title:                row.Title,
			Description:          postgres.TextPointer(row.Description),
			OwnerUserID:          uuid.UUID(row.OwnerUserID.Bytes),
			OwnerUserDisplayName: row.OwnerUserDisplayName,
			Official:             row.Official,
			Private:              row.Private,
			AllowedLanguages:     unnamedLanguages(row.LanguageCodeAllowList),
			AllowedActivities:    make([]Activity, 0, len(row.ActivityTypeIDAllowList)),
			allowedActivityIDs:   row.ActivityTypeIDAllowList,
		},
	}
}

func contestFromRow(row queries.FindContestByIDRow) Contest {
	return Contest{
		ID:                      uuid.UUID(row.ID.Bytes),
		ContestStart:            row.ContestStart.Time,
		ContestEnd:              row.ContestEnd.Time,
		RegistrationEnd:         row.RegistrationEnd.Time,
		Title:                   row.Title,
		Description:             postgres.TextPointer(row.Description),
		OwnerUserID:             uuid.UUID(row.OwnerUserID.Bytes),
		OwnerUserDisplayName:    row.OwnerUserDisplayName,
		Official:                row.Official,
		Private:                 row.Private,
		LanguageCodeAllowList:   row.LanguageCodeAllowList,
		ActivityTypeIDAllowList: row.ActivityTypeIDAllowList,
		CreatedAt:               row.CreatedAt.Time,
		UpdatedAt:               row.UpdatedAt.Time,
		Deleted:                 row.DeletedAt.Valid,
	}
}

func (r *ContestsRepository) ListModerationParticipants(
	ctx context.Context,
	params ParticipantListParameters,
) ([]Participant, int, time.Time, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, 0, time.Time{}, err
	}

	rows, err := queries.New(executor).ListModerationParticipants(ctx, queries.ListModerationParticipantsParams{
		ContestID: postgres.UUID(params.ContestID),
		UserID:    postgres.NullableUUID(params.UserID),
		Query:     params.Query,
		PageSize:  int32(params.Page.Size()),
		StartFrom: params.Page.Offset32(),
	})
	if err != nil {
		return nil, 0, time.Time{}, fmt.Errorf("list contest participants: %w", err)
	}
	if len(rows) == 0 {
		return nil, 0, time.Time{}, ErrContestNotFound
	}

	participants := make([]Participant, 0, len(rows))
	for _, row := range rows {
		if !row.UserID.Valid {
			continue
		}
		participants = append(participants, Participant{
			UserID:        uuid.UUID(row.UserID.Bytes),
			DisplayName:   row.DisplayName.String,
			LanguageCodes: row.LanguageCodes,
			Rank:          int(row.ContestRank),
			Score:         row.Score,
			LogCount:      int(row.LogCount),
		})
	}
	return participants, int(rows[0].TotalSize), rows[0].ContestEnd.Time, nil
}
