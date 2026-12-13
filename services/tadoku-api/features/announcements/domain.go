package announcements

import (
	"net/url"
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contentlimits"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

const announcementHrefMaxLength = 2048

type Announcement struct {
	ID        uuid.UUID
	Namespace string
	Title     string
	Content   string
	Style     string
	Href      *string
	StartsAt  time.Time
	EndsAt    time.Time
	CreatedAt time.Time
	UpdatedAt time.Time
}

type AnnouncementList struct {
	Announcements []Announcement
	TotalSize     int
	NextPageToken string
}

func isValidAnnouncementStyle(style string) bool {
	switch style {
	case "success", "warning", "error", "info":
		return true
	default:
		return false
	}
}

func isValidAnnouncementHref(href string) bool {
	parsed, err := url.Parse(href)
	if err != nil {
		return false
	}
	if parsed.Scheme == "http" || parsed.Scheme == "https" {
		return parsed.Hostname() != "" && parsed.User == nil && parsed.Opaque == ""
	}
	if parsed.Scheme != "" || !strings.HasPrefix(href, "/") ||
		strings.HasPrefix(href, "//") || strings.HasPrefix(href, `/\`) {
		return false
	}
	return !strings.Contains(parsed.Path, `\`) &&
		(len(parsed.Path) < 2 || parsed.Path[1] != '/')
}

var (
	ErrAnnouncementNotFound      = errx.NewNotFoundError("announcement not found")
	ErrAnnouncementAlreadyExists = errx.NewConflictError("announcement already exists")
)

type CreateAnnouncementParameters struct {
	ID        *uuid.UUID
	Namespace string
	Title     string
	Content   string
	Style     string
	Href      *string
	StartsAt  time.Time
	EndsAt    time.Time
}

func (p CreateAnnouncementParameters) Validate() error {
	if p.ID != nil && *p.ID == uuid.Nil {
		return errx.NewInvalidInputError("id is required")
	}
	return validateAnnouncementFields(p.Namespace, p.Title, p.Content, p.Style, p.Href, p.StartsAt, p.EndsAt)
}

type UpdateAnnouncementParameters struct {
	ID        uuid.UUID
	Namespace string
	Title     string
	Content   string
	Style     string
	Href      *string
	StartsAt  time.Time
	EndsAt    time.Time
}

func (p UpdateAnnouncementParameters) Validate() error {
	if p.ID == uuid.Nil {
		return errx.NewInvalidInputError("id is required")
	}
	return validateAnnouncementFields(p.Namespace, p.Title, p.Content, p.Style, p.Href, p.StartsAt, p.EndsAt)
}

func validateAnnouncementFields(
	namespace, title, content, style string,
	href *string,
	startsAt, endsAt time.Time,
) error {
	if namespace == "" {
		return errx.NewInvalidInputError("namespace is required")
	}
	if utf8.RuneCountInString(namespace) > contentlimits.NamespaceMaxLength {
		return errx.NewInvalidInputError("namespace must be at most 50 characters")
	}
	if !storableText(namespace) {
		return errx.NewInvalidInputError("namespace must be valid UTF-8 without a NUL character")
	}
	if title == "" {
		return errx.NewInvalidInputError("title is required")
	}
	if !storableText(title) {
		return errx.NewInvalidInputError("title must be valid UTF-8 without a NUL character")
	}
	if content == "" {
		return errx.NewInvalidInputError("content is required")
	}
	if !storableText(content) {
		return errx.NewInvalidInputError("content must be valid UTF-8 without a NUL character")
	}
	if !isValidAnnouncementStyle(style) {
		return errx.NewInvalidInputError("style must be one of success, warning, error or info")
	}
	if href != nil && utf8.RuneCountInString(*href) > announcementHrefMaxLength {
		return errx.NewInvalidInputError("href must be at most 2048 characters")
	}
	if href != nil && *href != "" && !storableText(*href) {
		return errx.NewInvalidInputError("href must be valid UTF-8 without a NUL character")
	}
	if href != nil && *href != "" && !isValidAnnouncementHref(*href) {
		return errx.NewInvalidInputError("href must be an http(s) URL or a root-relative path")
	}
	if startsAt.IsZero() {
		return errx.NewInvalidInputError("starts_at is required")
	}
	if endsAt.IsZero() {
		return errx.NewInvalidInputError("ends_at is required")
	}
	if !startsAt.Before(endsAt) {
		return errx.NewInvalidInputError("ends_at must be after starts_at")
	}
	return nil
}

// storableText reports whether PostgreSQL text can hold s, which excludes NUL and invalid UTF-8.
func storableText(s string) bool {
	return utf8.ValidString(s) && strings.IndexByte(s, 0) < 0
}
