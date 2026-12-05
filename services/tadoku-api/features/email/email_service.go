package email

import (
	"context"
	"encoding/base64"
	"encoding/json"
	"errors"
	"maps"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/jobs"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/mail"
	"github.com/tadoku/tadoku/services/tadoku-api/infra/postgres"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/timex"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/uuidx"
)

type Sender interface {
	Send(ctx context.Context, id uuid.UUID, recipient, subject, text string, html *string) (string, error)
}

// Render returns a nil html for a plain-text render. Every error is retryable.
type Renderer interface {
	Render(
		ctx context.Context,
		template string,
		params map[string]string,
	) (subject, text string, html *string, err error)
}

type Service struct {
	repository *Repository
	sender     Sender
	renderer   Renderer
}

// A nil sender holds every email. Supply a sender only in deployments that enable delivery. A nil renderer renders
// the plain-text fallback.
func NewService(repository *Repository, sender Sender, renderer Renderer) *Service {
	if renderer == nil {
		renderer = textRenderer{}
	}
	return &Service{repository: repository, sender: sender, renderer: renderer}
}

// Write's caller persists every returned job in the same transaction.
func (s *Service) Write(ctx postgres.TxContext, message mail.Message) (WriteResult, error) {
	if _, ok := tenant.FromContext(ctx); !ok {
		return WriteResult{}, errx.NewUnavailableError("email tenant missing", nil)
	}

	if err := validate(message); err != nil {
		return WriteResult{}, err
	}

	subject, body, _, err := textRenderer{}.Render(ctx, string(message.Template), message.Params)
	if err != nil {
		return WriteResult{}, err
	}

	row := Email{
		ID:        uuidx.New(ctx),
		Template:  message.Template,
		Recipient: message.Recipient,
		Params:    maps.Clone(message.Params),
		Text:      &Content{Subject: subject, Text: body},
		Delivery:  Pending{},
		CreatedAt: timex.Now(ctx),
	}
	row.RecipientUserID = message.RecipientUserID
	if err := s.repository.insert(ctx, row); err != nil {
		return WriteResult{}, err
	}

	return WriteResult{EmailID: row.ID, Jobs: []jobs.Job{jobs.SendEmailV1{EmailID: row.ID}}}, nil
}

type cursor struct {
	Tenant string    `json:"tenant"`
	At     time.Time `json:"at"`
	ID     uuid.UUID `json:"id"`
}

func (s *Service) List(ctx context.Context, filter Filter) (Page, error) {
	key, ok := tenant.FromContext(ctx)
	if !ok {
		return Page{}, errx.NewUnavailableError("email tenant missing", nil)
	}
	if filter.Limit < 1 || filter.Limit > 100 {
		return Page{}, errx.NewInvalidInputError("email limit must be 1 to 100")
	}
	switch filter.Status {
	case "", StatusPending, StatusSent, StatusHeld, StatusFailed:
	default:
		return Page{}, errx.NewInvalidInputError("invalid email status")
	}
	if utf8.RuneCountInString(string(filter.Template)) > 100 {
		return Page{}, errx.NewInvalidInputError("email template filter must be at most 100 characters")
	}
	if !utf8.ValidString(string(filter.Template)) || strings.ContainsRune(string(filter.Template), 0) {
		return Page{}, errx.NewInvalidInputError("email template filter must be valid UTF-8 without a NUL character")
	}
	if !utf8.ValidString(filter.Recipient) || strings.ContainsRune(filter.Recipient, 0) {
		return Page{}, errx.NewInvalidInputError("email recipient filter must be valid UTF-8 without a NUL character")
	}

	var before *cursor
	if filter.Cursor != "" {
		raw, err := base64.RawURLEncoding.DecodeString(filter.Cursor)
		value := cursor{}
		if err != nil || len(filter.Cursor) > 2048 || json.Unmarshal(raw, &value) != nil ||
			value.Tenant != key.String() || value.ID == uuid.Nil || value.At.IsZero() {
			return Page{}, errx.NewInvalidInputError("invalid email cursor")
		}
		before = &value
	}

	rows, err := s.repository.list(ctx, filter, before)
	if err != nil {
		return Page{}, err
	}

	result := Page{Emails: rows}
	if len(rows) > filter.Limit {
		result.Emails = rows[:filter.Limit]
		last := result.Emails[len(result.Emails)-1]
		raw, err := json.Marshal(cursor{Tenant: key.String(), At: last.CreatedAt, ID: last.ID})
		if err != nil {
			return Page{}, err
		}
		result.NextCursor = base64.RawURLEncoding.EncodeToString(raw)
	}
	return result, nil
}

func (s *Service) Find(ctx context.Context, id uuid.UUID) (Email, error) {
	if _, ok := tenant.FromContext(ctx); !ok {
		return Email{}, errx.NewUnavailableError("email tenant missing", nil)
	}

	return s.repository.find(ctx, id)
}

func (s *Service) Send(ctx context.Context, id uuid.UUID) error { return s.SendAttempt(ctx, id, false) }

// final is set only for the queue's last delivery attempt.
func (s *Service) SendAttempt(ctx context.Context, id uuid.UUID, final bool) error {
	row, err := s.Find(ctx, id)
	if errx.KindOf(err) == errx.NotFound {
		return nil
	}
	if err != nil {
		return err
	}
	switch row.Delivery.(type) {
	case Pending, Failed:
	default:
		return nil
	}

	if row.Content == nil {
		var rendered Content
		rendered.Subject, rendered.Text, rendered.HTML, err = s.renderer.Render(ctx, string(row.Template), row.Params)
		if err != nil {
			return s.fail(ctx, id, final, err)
		}
		if err := s.repository.insertContent(ctx, id, rendered); err != nil {
			return err
		}

		row, err = s.Find(ctx, id)
		if err != nil {
			return err
		}
		if _, ok := row.Delivery.(Sent); ok {
			return nil
		}
		if row.Content == nil {
			return errx.NewInternalError("email content missing after it was stored")
		}
	}
	content := row.Content
	if s.holds(row.Tenant) {
		return s.repository.finish(ctx, id, Held{})
	}

	messageID, err := s.sender.Send(ctx, id, row.Recipient, content.Subject, content.Text, content.HTML)
	if err != nil {
		return s.fail(ctx, id, final, err)
	}

	finishCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	return s.repository.finish(finishCtx, id, Sent{At: timex.Now(ctx), ProviderMessageID: messageID})
}

func (s *Service) fail(ctx context.Context, id uuid.UUID, final bool, err error) error {
	if !final {
		return err
	}

	finishCtx, cancel := context.WithTimeout(context.WithoutCancel(ctx), 3*time.Second)
	defer cancel()
	return errors.Join(err, s.repository.finish(finishCtx, id, Failed{Error: err.Error()}))
}

func (s *Service) Retain(ctx context.Context) error {
	key, ok := tenant.FromContext(ctx)
	if !ok {
		return errx.NewUnavailableError("email tenant missing", nil)
	}

	days := int32(14)
	if key == tenant.Production() {
		days = 3
	}
	return s.repository.retain(ctx, timex.Now(ctx), days)
}

// Pass the job queue's error code for a failed job that recorded none.
func (s *Service) ReconcileFailures(ctx context.Context, exhaustedCode string) error {
	key, ok := tenant.FromContext(ctx)
	if !ok {
		return errx.NewUnavailableError("email tenant missing", nil)
	}

	return s.repository.reconcileFailures(ctx, s.holds(key), exhaustedCode)
}

func (s *Service) holds(key tenant.Key) bool {
	return key != tenant.Production() || s.sender == nil
}
