package e2e_test

import (
	"context"
	"encoding/json"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/jackc/pgx/v5/pgxpool"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/mail"
	"github.com/tadoku/tadoku/services/tadoku-api/features/email"
	"github.com/tadoku/tadoku/services/tadoku-api/features/jobqueue"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant/alltenants"
)

func recoveryMail() mail.Message {
	return mail.Message{Template: mail.AccountRecovery, Recipient: "reader@example.test", Params: map[string]string{
		"recovery_url": "https://account.tadoku.app/identity/recovery/secret",
	}}
}

func emailService() *email.Service {
	return email.NewService(email.NewRepository(api.db.AppPool), nil, emailRendering)
}

func writeEmail(t *testing.T, ctx context.Context, service *email.Service, message mail.Message) uuid.UUID {
	t.Helper()
	return writeEmailWithPool(t, ctx, api.db.AppPool, service, message)
}

func writeEmailWithPool(
	t *testing.T,
	ctx context.Context,
	pool *pgxpool.Pool,
	service *email.Service,
	message mail.Message,
) uuid.UUID {
	t.Helper()
	var id uuid.UUID
	err := postgres.RunInTransaction(ctx, pool, func(ctx postgres.TxContext) error {
		result, err := service.Write(ctx, message)
		if err != nil {
			return err
		}
		id = result.EmailID
		return jobqueue.NewService(jobqueue.NewRepository(pool)).Enqueue(ctx, result.Jobs...)
	})
	if err != nil {
		t.Fatal(err)
	}
	return id
}

func TestEmailWriteValidation(t *testing.T) {
	cases := []struct {
		name    string
		message mail.Message
	}{
		{"unknown", mail.Message{Template: "unknown", Recipient: "reader@example.test"}},
		{"missing", mail.Message{Template: mail.AccountRecovery, Recipient: "reader@example.test"}},
		{"unexpected",
			mail.Message{Template: mail.AccountRecovery,
				Recipient: "reader@example.test",
				Params: map[string]string{
					"recovery_url": "https://tadoku.app/recover", "extra": "secret"}}},
		{"empty",
			mail.Message{Template: mail.AccountRecovery,
				Recipient: "reader@example.test",
				Params:    map[string]string{"recovery_url": ""}}},
		{"email changed missing",
			mail.Message{Template: mail.AccountEmailChanged,
				Recipient: "reader@example.test",
				Params:    map[string]string{"new_email": "new@example.test"}}},
	}
	for _, raw := range []string{"https://evil.test/recover",
		"javascript:alert(1)",
		"https://tadoku.app.evil.test/recover",
		"https://tadoku.app@evil.test/",
		"http://account.tadoku.app/recover",
		"https://evil.preview.tadoku.app.evil.test/"} {
		m := recoveryMail()
		m.Params["recovery_url"] = raw
		cases = append(cases, struct {
			name    string
			message mail.Message
		}{raw, m})
	}
	for _, recipient := range []string{"bad", "a@example.test\r\nBcc: b@example.test", "Name <a@example.test>"} {
		m := recoveryMail()
		m.Recipient = recipient
		cases = append(cases, struct {
			name    string
			message mail.Message
		}{recipient, m})
	}
	for _, tc := range cases {
		t.Run(tc.name, func(t *testing.T) {
			ctx := tenant.WithKey(t.Context(), tenant.Production())
			err := postgres.RunInTransaction(ctx, api.db.AppPool, func(ctx postgres.TxContext) error {
				_, err := emailService().Write(ctx, tc.message)
				return err
			})
			if errx.KindOf(err) != errx.InvalidInput {
				t.Errorf("write error=%v kind=%v, want invalid input", err, errx.KindOf(err))
			}
		})
	}
}

func TestEmailWriteTransactionAndPayload(t *testing.T) {
	api.reset(t, "")
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	service := emailService()
	err := postgres.RunInTransaction(alltenants.With(t.Context()), api.db.AppPool, func(ctx postgres.TxContext) error {
		_, err := service.Write(ctx, recoveryMail())
		return err
	})
	if errx.KindOf(err) != errx.Unavailable {
		t.Errorf("write without a tenant = %v, want unavailable", err)
	}
	aborted := errors.New("business operation failed")
	err = postgres.RunInTransaction(ctx, api.db.AppPool, func(ctx postgres.TxContext) error {
		result, err := service.Write(ctx, recoveryMail())
		if err != nil {
			return err
		}
		if err = jobqueue.NewService(jobqueue.NewRepository(api.db.AppPool)).Enqueue(ctx, result.Jobs...); err != nil {
			return err
		}
		return aborted
	})
	if !errors.Is(err, aborted) {
		t.Fatalf("rollback cause=%v", err)
	}
	var count int
	if err := api.db.Pool.QueryRow(ctx,
		"select (select count(*) from emails)+(select count(*) from jobs)").Scan(&count); err != nil || count != 0 {
		t.Fatalf("rollback count=%d err=%v", count, err)
	}
	id := writeEmail(t, ctx, service, recoveryMail())
	var payload []byte
	if err := api.db.Pool.QueryRow(ctx,
		"select payload from jobs where task_type='email.send.v1'").Scan(&payload); err != nil {
		t.Fatal(err)
	}
	var fields map[string]string
	if err := json.Unmarshal(payload, &fields); err != nil || len(fields) != 1 || fields["email_id"] != id.String() {
		t.Fatalf("payload=%s err=%v", payload, err)
	}
	row, err := service.Find(ctx, id)
	if err != nil {
		t.Fatal(err)
	}
	if row.Recipient != "reader@example.test" || row.Content != nil {
		t.Errorf("written row=%+v, want the recipient and no content before the first send attempt", row)
	}
	if _, ok := row.Delivery.(email.Pending); !ok {
		t.Errorf("delivery=%T", row.Delivery)
	}
	changed := mail.Message{Template: mail.AccountEmailChanged,
		Recipient: "old@example.test",
		Params: map[string]string{"new_email": "new@example.test",
			"changed_at": "2026-10-19T12:00:00Z"}}
	changedID := writeEmail(t, ctx, service, changed)
	if err := service.Send(ctx, changedID); err != nil {
		t.Fatal(err)
	}
	row, err = service.Find(ctx, changedID)
	if err != nil || row.Content == nil ||
		!strings.Contains(row.Content.Text, "new@example.test") ||
		!strings.Contains(row.Content.Text, changed.Params["changed_at"]) {
		t.Fatalf("changed row=%+v err=%v", row, err)
	}
}

func TestEmailRecoveryAllowedHosts(t *testing.T) {
	api.reset(t, "")
	ctx := tenant.WithKey(t.Context(), tenant.Production())
	for _, host := range []string{
		"tadoku.app", "account.tadoku.app", "admin.tadoku.app", "authv2.tadoku.app",
		"pr-1549.preview.tadoku.app", "pr-1549.account.preview.tadoku.app",
		"pr-1549.admin.preview.tadoku.app", "pr-1549.authv2.preview.tadoku.app",
		"tadoku.dev.lab", "account.tadoku.dev.lab", "admin.tadoku.dev.lab", "authv2.tadoku.dev.lab",
		"email-branch.tadoku.dev.lab", "email-branch.account.tadoku.dev.lab",
		"email-branch.admin.tadoku.dev.lab", "email-branch.authv2.tadoku.dev.lab",
	} {
		t.Run(host, func(t *testing.T) {
			message := recoveryMail()
			message.Params["recovery_url"] = "https://" + host + "/identity/recovery/secret"
			id := writeEmail(t, ctx, emailService(), message)
			if err := emailService().Send(ctx, id); err != nil {
				t.Fatal(err)
			}
			row, err := emailService().Find(ctx, id)
			if err != nil {
				t.Fatal(err)
			}
			if row.Content == nil || !strings.Contains(row.Content.Text, message.Params["recovery_url"]) {
				t.Errorf("recovery link missing from rendered email: %+v", row.Content)
			}
		})
	}
}
