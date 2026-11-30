package languages

import (
	"context"
	"fmt"

	"github.com/jackc/pgx/v5/pgxpool"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/languages"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

type LanguagesRepository struct {
	db *pgxpool.Pool
}

func NewLanguagesRepository(db *pgxpool.Pool) *LanguagesRepository {
	return &LanguagesRepository{db: db}
}

func (r *LanguagesRepository) CreateLanguage(ctx context.Context, parameters CreateLanguageParameters) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	err = queries.New(executor).CreateLanguage(ctx, queries.CreateLanguageParams{
		Code: parameters.Code,
		Name: parameters.Name,
	})
	if postgres.IsUniqueViolation(err) {
		return ErrLanguageAlreadyExists
	}
	if err != nil {
		return fmt.Errorf("create language: %w", err)
	}
	return nil
}

func (r *LanguagesRepository) UpdateLanguage(ctx context.Context, parameters UpdateLanguageParameters) error {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return err
	}

	updated, err := queries.New(executor).UpdateLanguage(ctx, queries.UpdateLanguageParams{
		Code: parameters.Code,
		Name: parameters.Name,
	})
	if err != nil {
		return fmt.Errorf("update language: %w", err)
	}
	if updated == 0 {
		return ErrLanguageNotFound
	}
	return nil
}

func (r *LanguagesRepository) ListLanguages(ctx context.Context) ([]Language, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListLanguages(ctx)
	if err != nil {
		return nil, fmt.Errorf("list languages: %w", err)
	}

	result := make([]Language, 0, len(rows))
	for _, row := range rows {
		result = append(result, Language{
			Code: row.Code,
			Name: row.Name,
		})
	}
	return result, nil
}

func (r *LanguagesRepository) LanguageNames(ctx context.Context, codes []string) (map[string]string, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return nil, err
	}

	rows, err := queries.New(executor).ListLanguageNames(ctx, codes)
	if err != nil {
		return nil, fmt.Errorf("list language names: %w", err)
	}
	names := make(map[string]string, len(rows))
	for _, row := range rows {
		names[row.Code] = row.Name
	}
	return names, nil
}

func (r *LanguagesRepository) LanguagesExist(ctx context.Context, codes []string) (bool, error) {
	executor, err := postgres.Executor(ctx, r.db)
	if err != nil {
		return false, err
	}

	exist, err := queries.New(executor).LanguagesExist(ctx, codes)
	if err != nil {
		return false, fmt.Errorf("check languages exist: %w", err)
	}
	return exist, nil
}
