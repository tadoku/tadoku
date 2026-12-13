package identity

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"strings"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

type ReadService struct {
	repository *readRepository
}

func NewReader(pool *pgxpool.Pool) *ReadService {
	return &ReadService{repository: &readRepository{pool: pool}}
}

func (s *ReadService) FindAccount(ctx context.Context, userID uuid.UUID) (Account, error) {
	if _, ok := tenant.FromContext(ctx); !ok {
		return Account{}, errx.NewUnavailableError("identity accounts require a tenant", postgres.ErrNoTenant)
	}
	return s.repository.find(ctx, userID)
}

func (s *ReadService) UserExists(ctx context.Context, userID uuid.UUID) (bool, error) {
	_, err := s.FindAccount(ctx, userID)
	if errx.KindOf(err) == errx.NotFound {
		return false, nil
	}
	return err == nil, err
}

type readCursor struct {
	Tenant string `json:"tenant"`
	Query  string `json:"query"`
	After  string `json:"after"`
}

func (s *ReadService) ListAccounts(ctx context.Context, query ListAccounts) (AccountPage, error) {
	if err := validateAccountQuery(query.Query); err != nil {
		return AccountPage{}, err
	}
	if query.Limit <= 0 {
		query.Limit = 100
	}
	if query.Limit > 500 {
		query.Limit = 500
	}

	key, ok := tenant.FromContext(ctx)
	if !ok {
		return AccountPage{}, errx.NewUnavailableError("identity accounts require a tenant", postgres.ErrNoTenant)
	}
	after := uuid.Nil
	if query.Cursor != "" {
		raw, decodeErr := base64.RawURLEncoding.DecodeString(query.Cursor)
		var cursor readCursor
		if decodeErr != nil ||
			json.Unmarshal(raw, &cursor) != nil ||
			cursor.Tenant != key.String() ||
			cursor.Query != query.Query {
			return AccountPage{}, errx.NewInvalidInputError("invalid account cursor")
		}
		parsed, err := uuid.Parse(cursor.After)
		if err != nil {
			return AccountPage{}, errx.NewInvalidInputError("invalid account cursor")
		}
		after = parsed
	}

	accounts, err := s.repository.list(ctx, query.Query, after, query.Limit+1)
	if err != nil {
		return AccountPage{}, err
	}
	page := AccountPage{Accounts: accounts}
	if len(accounts) > query.Limit {
		page.Accounts = accounts[:query.Limit]
		raw, _ := json.Marshal(readCursor{
			Tenant: key.String(),
			Query:  query.Query,
			After:  page.Accounts[query.Limit-1].ID.String(),
		})
		page.NextCursor = base64.RawURLEncoding.EncodeToString(raw)
	}
	return page, nil
}

// ListAccountsNewestFirst returns one page of the accounts whose email or display name contains query, newest first
// with ties broken by ID descending, and how many accounts match.
func (s *ReadService) ListAccountsNewestFirst(
	ctx context.Context,
	query string,
	page paging.Page,
) (AccountList, error) {
	if err := validateAccountQuery(query); err != nil {
		return AccountList{}, err
	}
	if _, ok := tenant.FromContext(ctx); !ok {
		return AccountList{}, errx.NewUnavailableError("identity accounts require a tenant", postgres.ErrNoTenant)
	}

	return s.repository.listNewestFirst(ctx, query, page)
}

func validateAccountQuery(query string) error {
	if !utf8.ValidString(query) || strings.ContainsRune(query, 0) {
		return errx.NewInvalidInputError("account query must be valid UTF-8 without a NUL character")
	}
	return nil
}
