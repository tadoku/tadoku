package tokens

import (
	"errors"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
)

var ErrTenantNotServed = errors.New("tenant not served by this deployment")

type Scope string

const EmailRead Scope = "email:read"

type Token struct {
	ID                    uuid.UUID
	Name                  string
	Scopes                []Scope
	CreatedAt, ExpiresAt  time.Time
	LastUsedAt, RevokedAt *time.Time
}
type Principal struct {
	Tenant  tenant.Key
	TokenID uuid.UUID
}
type Create struct {
	Name      string
	Scopes    []Scope
	ExpiresIn time.Duration
}
type Issued struct {
	Token  Token
	Secret string
}
