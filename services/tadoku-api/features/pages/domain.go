package pages

import (
	"strings"
	"time"
	"unicode/utf8"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/domain/contentlimits"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

type Page struct {
	ID          uuid.UUID
	Namespace   string
	Slug        string
	Title       string
	HTML        string
	PublishedAt *time.Time
	CreatedAt   *time.Time
	UpdatedAt   *time.Time
}

// IsPublished is the publication rule. ListPages applies it in SQL to the cutoff it receives, so change both together.
func (p Page) IsPublished(now time.Time) bool {
	return p.PublishedAt != nil && !p.PublishedAt.After(now)
}

type PageContent struct {
	ID        uuid.UUID
	Title     string
	HTML      string
	CreatedAt time.Time
}

type PageVersion struct {
	PageContent
	Version int
}

var (
	ErrPageNotFound      = errx.NewNotFoundError("page not found")
	ErrPageAlreadyExists = errx.NewConflictError("page already exists")
)

type CreatePageParameters struct {
	ID          *uuid.UUID
	Namespace   string
	Slug        string
	Title       string
	HTML        string
	PublishedAt *time.Time
}

func (p CreatePageParameters) Validate() error {
	if p.ID != nil && *p.ID == uuid.Nil {
		return errx.NewInvalidInputError("id is required")
	}
	return validatePageFields(p.Namespace, p.Slug, p.Title, p.HTML)
}

type UpdatePageParameters struct {
	ID          uuid.UUID
	Namespace   string
	Slug        string
	Title       string
	HTML        string
	PublishedAt *time.Time
}

func (p UpdatePageParameters) Validate() error {
	if p.ID == uuid.Nil {
		return errx.NewInvalidInputError("id is required")
	}
	return validatePageFields(p.Namespace, p.Slug, p.Title, p.HTML)
}

func validatePageFields(namespace, slug, title, html string) error {
	if namespace == "" {
		return errx.NewInvalidInputError("namespace is required")
	}
	if utf8.RuneCountInString(namespace) > contentlimits.NamespaceMaxLength {
		return errx.NewInvalidInputError("namespace must be at most 50 characters")
	}
	if !storableText(namespace) {
		return errx.NewInvalidInputError("namespace must be valid UTF-8 without a NUL character")
	}
	if utf8.RuneCountInString(slug) <= 1 {
		return errx.NewInvalidInputError("slug must be at least 2 characters")
	}
	if utf8.RuneCountInString(slug) > contentlimits.SlugMaxLength {
		return errx.NewInvalidInputError("slug must be at most 200 characters")
	}
	if slug != strings.ToLower(slug) {
		return errx.NewInvalidInputError("slug must be lowercase")
	}
	if !storableText(slug) {
		return errx.NewInvalidInputError("slug must be valid UTF-8 without a NUL character")
	}
	if title == "" {
		return errx.NewInvalidInputError("title is required")
	}
	if !storableText(title) {
		return errx.NewInvalidInputError("title must be valid UTF-8 without a NUL character")
	}
	if html == "" {
		return errx.NewInvalidInputError("html is required")
	}
	if !storableText(html) {
		return errx.NewInvalidInputError("html must be valid UTF-8 without a NUL character")
	}
	return nil
}

type NamespaceCount struct {
	Namespace string
	Count     int
}

type PageList struct {
	Pages         []Page
	TotalSize     int
	NextPageToken string
}

// storableText reports whether PostgreSQL text can hold s, which excludes NUL and invalid UTF-8.
func storableText(s string) bool {
	return utf8.ValidString(s) && strings.IndexByte(s, 0) < 0
}
