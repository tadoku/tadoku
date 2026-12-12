package announcements_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/announcements"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func TestEmptyNamespaceIsRejectedBeforeStorage(t *testing.T) {
	service := announcements.NewService(nil)
	_, err := service.ListActiveAnnouncements(context.Background(), "")
	if errx.KindOf(err) != errx.InvalidInput || err.Error() != "namespace is required" {
		t.Errorf("error=%v, want invalid input %q", err, "namespace is required")
	}
}

func TestAnnouncementReadsTreatNonStorableNamespaceAsNotFound(t *testing.T) {
	t.Parallel()

	service := announcements.NewService(nil)
	id := uuid.MustParse("11111111-1111-4111-8111-111111111111")

	for _, test := range []struct {
		name      string
		namespace string
	}{
		{name: "NUL", namespace: "x\x00"},
		{name: "invalid UTF-8", namespace: "x\xff"},
	} {
		t.Run("find/"+test.name, func(t *testing.T) {
			_, err := service.FindAnnouncementByID(context.Background(), test.namespace, id)
			if !errors.Is(err, announcements.ErrAnnouncementNotFound) {
				t.Errorf("error=%v, want %v", err, announcements.ErrAnnouncementNotFound)
			}
		})
		t.Run("list/"+test.name, func(t *testing.T) {
			got, err := service.ListAnnouncements(context.Background(), test.namespace, paging.Page{})
			if err != nil {
				t.Fatalf("error=%v, want nil", err)
			}
			if got == nil || len(got.Announcements) != 0 || got.TotalSize != 0 || got.NextPageToken != "" {
				t.Errorf("list=%#v, want empty page", got)
			}
		})
		t.Run("delete/"+test.name, func(t *testing.T) {
			if err := service.DeleteAnnouncement(context.Background(), test.namespace, id); err != nil {
				t.Errorf("error=%v, want nil", err)
			}
		})
	}
}

func TestUpdateAnnouncementRejectsInvalidInputBeforeStorage(t *testing.T) {
	service := announcements.NewService(nil)
	_, err := service.UpdateAnnouncement(context.Background(), announcements.UpdateAnnouncementParameters{})
	if errx.KindOf(err) != errx.InvalidInput || err.Error() != "id is required" {
		t.Errorf("error=%v, want invalid input %q", err, "id is required")
	}
}

func TestCreateAnnouncementParametersValidation(t *testing.T) {
	t.Parallel()
	valid := announcements.CreateAnnouncementParameters{
		Namespace: "main",
		Title:     "Title",
		Content:   "Content",
		Style:     "info",
		StartsAt:  time.Date(2026, 9, 12, 0, 0, 0, 0, time.UTC),
		EndsAt:    time.Date(2026, 9, 13, 0, 0, 0, 0, time.UTC),
	}
	for _, style := range []string{"info", "success", "warning", "error"} {
		t.Run(style, func(t *testing.T) {
			parameters := valid
			parameters.Style = style
			if err := parameters.Validate(); err != nil {
				t.Errorf("valid parameters rejected: %v", err)
			}
		})
	}
	for _, test := range []struct {
		name    string
		change  func(*announcements.CreateAnnouncementParameters)
		message string
	}{
		{
			name: "nil ID",
			change: func(p *announcements.CreateAnnouncementParameters) {
				id := uuid.Nil
				p.ID = &id
			},
			message: "id is required",
		},
		{name: "namespace", change: func(p *announcements.CreateAnnouncementParameters) { p.Namespace = "" }, message: "namespace is required"},
		{name: "long namespace", change: func(p *announcements.CreateAnnouncementParameters) { p.Namespace = strings.Repeat("a", 51) }, message: "namespace must be at most 50 characters"},
		{name: "title", change: func(p *announcements.CreateAnnouncementParameters) { p.Title = "" }, message: "title is required"},
		{name: "content", change: func(p *announcements.CreateAnnouncementParameters) { p.Content = "" }, message: "content is required"},
		{name: "style", change: func(p *announcements.CreateAnnouncementParameters) { p.Style = "other" }, message: "style must be one of success, warning, error or info"},
		{name: "empty style", change: func(p *announcements.CreateAnnouncementParameters) { p.Style = "" }, message: "style must be one of success, warning, error or info"},
		{name: "style case", change: func(p *announcements.CreateAnnouncementParameters) { p.Style = "INFO" }, message: "style must be one of success, warning, error or info"},
		{name: "starts at", change: func(p *announcements.CreateAnnouncementParameters) { p.StartsAt = time.Time{} }, message: "starts_at is required"},
		{name: "ends at", change: func(p *announcements.CreateAnnouncementParameters) { p.EndsAt = time.Time{} }, message: "ends_at is required"},
		{name: "equal dates", change: func(p *announcements.CreateAnnouncementParameters) { p.EndsAt = p.StartsAt }, message: "ends_at must be after starts_at"},
		{name: "reversed dates", change: func(p *announcements.CreateAnnouncementParameters) { p.EndsAt = p.StartsAt.Add(-time.Second) }, message: "ends_at must be after starts_at"},
	} {
		t.Run(test.name, func(t *testing.T) {
			parameters := valid
			test.change(&parameters)
			err := parameters.Validate()
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.message {
				t.Errorf("error=%v, want invalid input %q", err, test.message)
			}
		})
	}

	valid.Namespace = strings.Repeat("a", 50)
	if err := valid.Validate(); err != nil {
		t.Errorf("50-rune namespace rejected: %v", err)
	}
}

func TestCreateAnnouncementParametersHrefValidation(t *testing.T) {
	t.Parallel()
	parameters := announcements.CreateAnnouncementParameters{
		Namespace: "main",
		Title:     "Title",
		Content:   "Content",
		Style:     "info",
		StartsAt:  time.Date(2026, 9, 12, 0, 0, 0, 0, time.UTC),
		EndsAt:    time.Date(2026, 9, 13, 0, 0, 0, 0, time.UTC),
	}

	for _, href := range []string{
		"",
		"/news",
		"/contests/123",
		"/news?x=1#frag",
		"https://example.test/news",
		"http://example.test",
		"/" + strings.Repeat("a", 2047),
	} {
		t.Run("valid "+href, func(t *testing.T) {
			parameters := parameters
			parameters.Href = &href
			if err := parameters.Validate(); err != nil {
				t.Errorf("valid href %q rejected: %v", href, err)
			}
		})
	}

	for _, test := range []struct {
		href    string
		message string
	}{
		{href: "news", message: "href must be an http(s) URL or a root-relative path"},
		{href: "//example.test/news", message: "href must be an http(s) URL or a root-relative path"},
		{href: `/\example.test/news`, message: "href must be an http(s) URL or a root-relative path"},
		{href: "/%5cevil.com", message: "href must be an http(s) URL or a root-relative path"},
		{href: "/%2fevil.com", message: "href must be an http(s) URL or a root-relative path"},
		{href: "http:", message: "href must be an http(s) URL or a root-relative path"},
		{href: "https://", message: "href must be an http(s) URL or a root-relative path"},
		{href: "http:evil.com", message: "href must be an http(s) URL or a root-relative path"},
		{href: "https:/evil.com", message: "href must be an http(s) URL or a root-relative path"},
		{href: "https://user@host/path", message: "href must be an http(s) URL or a root-relative path"},
		{href: "javascript:alert(1)", message: "href must be an http(s) URL or a root-relative path"},
		{href: "data:text/html,<script>alert(1)</script>", message: "href must be an http(s) URL or a root-relative path"},
		{href: "vbscript:msgbox(1)", message: "href must be an http(s) URL or a root-relative path"},
		{href: "https://example.test/%gh", message: "href must be an http(s) URL or a root-relative path"},
		{href: "/" + strings.Repeat("a", 2048), message: "href must be at most 2048 characters"},
		{href: "/\xff", message: "href must be valid UTF-8 without a NUL character"},
		{href: "https://example.test/\xff\xfe", message: "href must be valid UTF-8 without a NUL character"},
		{href: "https://example.test/news#\x00", message: "href must be valid UTF-8 without a NUL character"},
	} {
		t.Run("invalid "+test.href, func(t *testing.T) {
			parameters := parameters
			parameters.Href = &test.href
			err := parameters.Validate()
			if errx.KindOf(err) != errx.InvalidInput || err.Error() != test.message {
				t.Errorf("error=%v, want invalid input %q for href %q", err, test.message, test.href)
			}
		})
	}
}
