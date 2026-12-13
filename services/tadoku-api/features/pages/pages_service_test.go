package pages_test

import (
	"context"
	"errors"
	"strings"
	"testing"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/pages"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/paging"
)

func TestPageListAndDeleteTreatNonStorableNamespaceAsNotFound(t *testing.T) {
	t.Parallel()

	service := pages.NewService(nil)
	id := uuid.MustParse("11111111-1111-4111-8111-111111111111")

	for _, test := range []struct {
		name      string
		namespace string
	}{
		{name: "NUL", namespace: "x\x00"},
		{name: "invalid UTF-8", namespace: "x\xff"},
	} {
		t.Run("list/"+test.name, func(t *testing.T) {
			got, err := service.ListPages(context.Background(), test.namespace, false, paging.Page{})
			if err != nil {
				t.Fatalf("error=%v, want nil", err)
			}
			if got == nil || len(got.Pages) != 0 || got.TotalSize != 0 || got.NextPageToken != "" {
				t.Errorf("list=%#v, want empty page", got)
			}
		})
		t.Run("delete/"+test.name, func(t *testing.T) {
			if err := service.DeletePage(context.Background(), test.namespace, id); err != nil {
				t.Errorf("error=%v, want nil", err)
			}
		})
	}
}

func TestPageVersionsTreatNonStorableNamespaceAsNotFound(t *testing.T) {
	t.Parallel()

	service := pages.NewService(nil)
	pageID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	contentID := uuid.MustParse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1")

	for _, test := range []struct {
		name      string
		namespace string
	}{
		{name: "NUL", namespace: "x\x00"},
		{name: "invalid UTF-8", namespace: "x\xff"},
	} {
		t.Run("get/"+test.name, func(t *testing.T) {
			_, err := service.GetPageVersion(context.Background(), test.namespace, pageID, contentID)
			if !errors.Is(err, pages.ErrPageNotFound) {
				t.Errorf("error=%v, want %v", err, pages.ErrPageNotFound)
			}
		})
		t.Run("list/"+test.name, func(t *testing.T) {
			got, err := service.ListPageVersions(context.Background(), test.namespace, pageID)
			if err != nil {
				t.Fatalf("error=%v, want nil", err)
			}
			if len(got) != 0 {
				t.Errorf("list=%#v, want empty", got)
			}
		})
	}
}

func TestCreatePageParametersValidation(t *testing.T) {
	t.Parallel()
	valid := pages.CreatePageParameters{
		Namespace: "main",
		Slug:      "new-page",
		Title:     "Title",
		HTML:      "<p>Page</p>",
	}
	for _, test := range []struct {
		name    string
		change  func(*pages.CreatePageParameters)
		message string
	}{
		{
			name: "nil ID",
			change: func(p *pages.CreatePageParameters) {
				id := uuid.Nil
				p.ID = &id
			},
			message: "id is required",
		},
		{name: "namespace", change: func(p *pages.CreatePageParameters) { p.Namespace = "" }, message: "namespace is required"},
		{name: "long namespace", change: func(p *pages.CreatePageParameters) { p.Namespace = strings.Repeat("a", 51) }, message: "namespace must be at most 50 characters"},
		{name: "short slug", change: func(p *pages.CreatePageParameters) { p.Slug = "x" }, message: "slug must be at least 2 characters"},
		{name: "long slug", change: func(p *pages.CreatePageParameters) { p.Slug = strings.Repeat("a", 201) }, message: "slug must be at most 200 characters"},
		{name: "uppercase slug", change: func(p *pages.CreatePageParameters) { p.Slug = "New-page" }, message: "slug must be lowercase"},
		{name: "title", change: func(p *pages.CreatePageParameters) { p.Title = "" }, message: "title is required"},
		{name: "HTML", change: func(p *pages.CreatePageParameters) { p.HTML = "" }, message: "html is required"},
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

	valid.Slug = "日本"
	valid.Title = " "
	valid.HTML = "\t"
	if err := valid.Validate(); err != nil {
		t.Errorf("valid whitespace and Unicode fields rejected: %v", err)
	}

	valid.Slug = strings.Repeat("a", 200)
	if err := valid.Validate(); err != nil {
		t.Errorf("200-rune slug rejected: %v", err)
	}

	valid.Namespace = strings.Repeat("a", 50)
	if err := valid.Validate(); err != nil {
		t.Errorf("50-rune namespace rejected: %v", err)
	}
}

func TestUpdatePageParametersValidation(t *testing.T) {
	t.Parallel()
	valid := pages.UpdatePageParameters{
		ID:        uuid.MustParse("11111111-1111-4111-8111-111111111111"),
		Namespace: "main",
		Slug:      "new-page",
		Title:     "Title",
		HTML:      "<p>Page</p>",
	}
	for _, test := range []struct {
		name    string
		change  func(*pages.UpdatePageParameters)
		message string
	}{
		{name: "ID", change: func(p *pages.UpdatePageParameters) { p.ID = uuid.Nil }, message: "id is required"},
		{name: "namespace", change: func(p *pages.UpdatePageParameters) { p.Namespace = "" }, message: "namespace is required"},
		{name: "long namespace", change: func(p *pages.UpdatePageParameters) { p.Namespace = strings.Repeat("a", 51) }, message: "namespace must be at most 50 characters"},
		{name: "short slug", change: func(p *pages.UpdatePageParameters) { p.Slug = "x" }, message: "slug must be at least 2 characters"},
		{name: "long slug", change: func(p *pages.UpdatePageParameters) { p.Slug = strings.Repeat("a", 201) }, message: "slug must be at most 200 characters"},
		{name: "uppercase slug", change: func(p *pages.UpdatePageParameters) { p.Slug = "New-page" }, message: "slug must be lowercase"},
		{name: "title", change: func(p *pages.UpdatePageParameters) { p.Title = "" }, message: "title is required"},
		{name: "HTML", change: func(p *pages.UpdatePageParameters) { p.HTML = "" }, message: "html is required"},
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

	if err := valid.Validate(); err != nil {
		t.Errorf("valid parameters rejected: %v", err)
	}

	valid.Slug = strings.Repeat("a", 200)
	if err := valid.Validate(); err != nil {
		t.Errorf("200-rune slug rejected: %v", err)
	}

	valid.Namespace = strings.Repeat("a", 50)
	if err := valid.Validate(); err != nil {
		t.Errorf("50-rune namespace rejected: %v", err)
	}
}
