package authz

import (
	"context"
	"errors"
	"strings"
	"testing"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	requestidentity "github.com/tadoku/tadoku/services/tadoku-api/internal/identity"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/permissions"
)

func TestCurrentUserRoleTreatsNilIdentityAsGuest(t *testing.T) {
	service := NewService(nil, nil)

	role, err := service.CurrentUserRole(context.Background())
	if err != nil {
		t.Fatal(err)
	}
	if role != RoleGuest {
		t.Errorf("role = %q, want %q", role, RoleGuest)
	}
}

func TestCurrentUserRoleTreatsGuestActorAsGuest(t *testing.T) {
	service := NewService(nil, nil)
	ctx := requestidentity.WithUser(t.Context(), &requestidentity.User{})

	role, err := service.CurrentUserRole(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if role != RoleGuest {
		t.Errorf("role = %q, want %q", role, RoleGuest)
	}
}

func TestProxyAdminCheckRejectsNilSubject(t *testing.T) {
	service := NewService(nil, nil)

	_, err := service.ProxyAdminCheck(t.Context(), uuid.Nil)
	if errx.KindOf(err) != errx.InvalidInput {
		t.Errorf("ProxyAdminCheck() error kind = %v, want invalid input", errx.KindOf(err))
	}
	if err == nil || err.Error() != "subject must be a UUID" {
		t.Errorf("ProxyAdminCheck() error = %v, want %q", err, "subject must be a UUID")
	}
}

func TestCurrentUserRoleBannedTakesPrecedence(t *testing.T) {
	ctx := requestidentity.WithUser(t.Context(), &requestidentity.User{Actor: requestidentity.Account(uuid.New())})
	ctx = permissions.WithBanState(ctx, permissions.ConfirmedBan())
	service := NewService(nil, nil)

	role, err := service.CurrentUserRole(ctx)
	if err != nil {
		t.Fatal(err)
	}
	if role != RoleBanned {
		t.Errorf("role = %q, want %q", role, RoleBanned)
	}
}

func TestRoleUpdateParametersValidation(t *testing.T) {
	t.Parallel()

	valid := RoleUpdateParameters{
		UserID: uuid.MustParse("11111111-1111-4111-8111-111111111111"),
		Role:   RoleBanned,
		Reason: "moderation reason",
	}
	for _, test := range []struct {
		name   string
		change func(*RoleUpdateParameters)
		want   string
	}{
		{
			name: "nil user id",
			change: func(parameters *RoleUpdateParameters) {
				parameters.UserID = uuid.Nil
			},
			want: "user id is required",
		},
		{
			name: "unsupported role",
			change: func(parameters *RoleUpdateParameters) {
				parameters.Role = RoleAdmin
			},
			want: "role must be 'user' or 'banned'",
		},
		{
			name: "empty reason",
			change: func(parameters *RoleUpdateParameters) {
				parameters.Reason = ""
			},
			want: "reason is required",
		},
		{
			name: "whitespace-only reason",
			change: func(parameters *RoleUpdateParameters) {
				parameters.Reason = " "
			},
			want: "reason is required",
		},
		{
			name: "reason over character limit",
			change: func(parameters *RoleUpdateParameters) {
				parameters.Reason = strings.Repeat("あ", 1001)
			},
			want: "reason must be at most 1000 characters",
		},
		{
			name: "NUL in reason",
			change: func(parameters *RoleUpdateParameters) {
				parameters.Reason = "ban\x00"
			},
			want: "reason must be valid UTF-8 without a NUL character",
		},
		{
			name: "invalid UTF-8 in reason",
			change: func(parameters *RoleUpdateParameters) {
				parameters.Reason = "ban\xff"
			},
			want: "reason must be valid UTF-8 without a NUL character",
		},
	} {
		t.Run(test.name, func(t *testing.T) {
			parameters := valid
			test.change(&parameters)

			err := parameters.Validate()
			if errx.KindOf(err) != errx.InvalidInput {
				t.Errorf("Validate() error kind = %v, want invalid input", errx.KindOf(err))
			}
			if err == nil || err.Error() != test.want {
				t.Errorf("Validate() error = %v, want %q", err, test.want)
			}
		})
	}

	for _, reason := range []string{
		"  padded reason  ",
		strings.Repeat("a", 1000),
		" " + strings.Repeat("a", 1000) + " ",
		strings.Repeat("é", 501),
		strings.Repeat("あ", 1000),
	} {
		parameters := valid
		parameters.Reason = reason
		if err := parameters.Validate(); err != nil {
			t.Errorf("Validate() rejected %d-character reason: %v", utf8.RuneCountInString(reason), err)
		}
	}

	valid.Role = RoleUser
	if err := valid.Validate(); err != nil {
		t.Errorf("Validate() rejected user role: %v", err)
	}
}

func TestRoleUpdateKeepsStorageErrorKind(t *testing.T) {
	t.Parallel()

	tests := []struct {
		name string
		err  error
		want errx.Kind
	}{
		{name: "unclassified failure", err: errors.New("check violation"), want: errx.Unknown},
		{name: "outage", err: errx.NewUnavailableError("database unavailable", nil), want: errx.Unavailable},
	}

	for _, test := range tests {
		t.Run(test.name, func(t *testing.T) {
			t.Parallel()

			model, err := permissions.NewModel(Permissions)
			if err != nil {
				t.Fatal(err)
			}
			tuples := failingWrites{err: test.err}
			roles := NewRoles(permissions.NewChecker(tuples, model), permissions.NewRelationships(tuples, model))
			service := NewService(roles, failingUsers{err: test.err})
			ctx := productionContext(t)
			parameters := RoleUpdateParameters{UserID: uuid.New(), Role: RoleBanned, Reason: "moderation reason"}

			_, err = service.PrepareRoleUpdate(ctx, parameters)
			if !errors.Is(err, test.err) || errx.KindOf(err) != test.want {
				t.Errorf("PrepareRoleUpdate() error = %v (kind %v), want kind %v", err, errx.KindOf(err), test.want)
			}

			err = service.UpdateRole(ctx, RoleUpdate{userID: parameters.UserID, banned: true})
			if !errors.Is(err, test.err) || errx.KindOf(err) != test.want {
				t.Errorf("UpdateRole() error = %v (kind %v), want kind %v", err, errx.KindOf(err), test.want)
			}
		})
	}
}

type failingWrites struct {
	permissions.Tuples
	err error
}

func (failingWrites) Subjects(context.Context, []permissions.SubjectsKey) ([]permissions.Tuple, error) {
	return nil, nil
}

func (failingWrites) Read(context.Context, permissions.TupleFilter) ([]permissions.Tuple, error) {
	return nil, nil
}

func (w failingWrites) Insert(context.Context, []permissions.Tuple) error {
	return w.err
}

func (w failingWrites) Delete(context.Context, []permissions.Tuple) error {
	return w.err
}

type failingUsers struct {
	identity.Reader
	err error
}

func (u failingUsers) UserExists(context.Context, uuid.UUID) (bool, error) {
	return false, u.err
}
