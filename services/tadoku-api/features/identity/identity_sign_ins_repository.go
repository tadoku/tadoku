package identity

import (
	"context"
	"fmt"
	"time"

	"github.com/google/uuid"
	queries "github.com/tadoku/tadoku/services/tadoku-api/generated/sqlc/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
)

func (r *Repository) listSignIns(
	ctx context.Context,
	userID uuid.UUID,
	cutoff time.Time,
	pageSize, offset int32,
) (SignInPage, error) {
	db, err := postgres.Executor(ctx, r.pool)
	if err != nil {
		return SignInPage{}, err
	}

	rows, err := queries.New(db).ListSignIns(ctx, queries.ListSignInsParams{
		UserID:    postgres.UUID(userID),
		Cutoff:    postgres.Timestamptz(cutoff),
		StartFrom: offset,
		PageSize:  pageSize,
	})
	if err != nil {
		return SignInPage{}, fmt.Errorf("list sign-ins: %w", err)
	}

	page := SignInPage{SignIns: make([]SignIn, 0, len(rows))}
	for _, row := range rows {
		page.TotalSize = int(row.TotalSize)
		if !row.SignedInAt.Valid {
			continue
		}

		page.SignIns = append(page.SignIns, SignIn{
			SignedInAt:          row.SignedInAt.Time.UTC(),
			Method:              row.Method.String,
			Browser:             row.Browser.String,
			BrowserMajorVersion: postgres.Int4Pointer(row.BrowserMajorVersion),
			OS:                  row.Os.String,
			IPAddress:           row.IpAddress,
			UserAgent:           postgres.TextPointer(row.UserAgent),
		})
	}
	return page, nil
}
