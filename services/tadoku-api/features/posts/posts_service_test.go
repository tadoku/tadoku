package posts_test

import (
	"context"
	"errors"
	"strings"
	"testing"
	"time"

	"github.com/google/uuid"
	"github.com/tadoku/tadoku/services/tadoku-api/features/posts"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/errx"
)

func TestDeletePostTreatsNonStorableNamespaceAsNotFound(t *testing.T) {
	t.Parallel()

	service := posts.NewService(nil)
	id := uuid.MustParse("11111111-1111-4111-8111-111111111111")

	for _, test := range []struct {
		name      string
		namespace string
	}{
		{name: "NUL", namespace: "x\x00"},
		{name: "invalid UTF-8", namespace: "x\xff"},
	} {
		t.Run("delete/"+test.name, func(t *testing.T) {
			if err := service.DeletePost(context.Background(), test.namespace, id); err != nil {
				t.Errorf("error=%v, want nil", err)
			}
		})
	}
}

func TestPostVersionReadsTreatNonStorableNamespaceAsNotFound(t *testing.T) {
	t.Parallel()

	service := posts.NewService(nil)
	postID := uuid.MustParse("11111111-1111-4111-8111-111111111111")
	contentID := uuid.MustParse("aaaaaaaa-aaaa-4aaa-8aaa-aaaaaaaaaaa1")

	for _, test := range []struct {
		name      string
		namespace string
	}{
		{name: "NUL", namespace: "x\x00"},
		{name: "invalid UTF-8", namespace: "x\xff"},
	} {
		t.Run("get/"+test.name, func(t *testing.T) {
			_, err := service.GetPostVersion(context.Background(), test.namespace, postID, contentID)
			if !errors.Is(err, posts.ErrPostNotFound) {
				t.Errorf("error=%v, want %v", err, posts.ErrPostNotFound)
			}
		})
		t.Run("list/"+test.name, func(t *testing.T) {
			got, err := service.ListPostVersions(context.Background(), test.namespace, postID)
			if err != nil {
				t.Fatalf("error=%v, want nil", err)
			}
			if len(got) != 0 {
				t.Errorf("list=%#v, want empty", got)
			}
		})
	}
}

func TestCreatePostParametersValidation(t *testing.T) {
	t.Parallel()
	valid := posts.CreatePostParameters{
		Namespace: "main",
		Slug:      "first-post",
		Title:     "Title",
		Content:   "Content",
	}
	for _, test := range []struct {
		name    string
		change  func(*posts.CreatePostParameters)
		message string
	}{
		{
			name: "nil ID",
			change: func(p *posts.CreatePostParameters) {
				id := uuid.Nil
				p.ID = &id
			},
			message: "id is required",
		},
		{name: "namespace", change: func(p *posts.CreatePostParameters) { p.Namespace = "" }, message: "namespace is required"},
		{name: "long namespace", change: func(p *posts.CreatePostParameters) { p.Namespace = strings.Repeat("a", 51) }, message: "namespace must be at most 50 characters"},
		{name: "slug", change: func(p *posts.CreatePostParameters) { p.Slug = "" }, message: "slug must be at least 2 characters"},
		{name: "one character slug", change: func(p *posts.CreatePostParameters) { p.Slug = "a" }, message: "slug must be at least 2 characters"},
		{name: "one Unicode character slug", change: func(p *posts.CreatePostParameters) { p.Slug = "日" }, message: "slug must be at least 2 characters"},
		{name: "long slug", change: func(p *posts.CreatePostParameters) { p.Slug = strings.Repeat("a", 201) }, message: "slug must be at most 200 characters"},
		{name: "uppercase slug", change: func(p *posts.CreatePostParameters) { p.Slug = "First-post" }, message: "slug must be lowercase"},
		{name: "uppercase Unicode slug", change: func(p *posts.CreatePostParameters) { p.Slug = "Éé" }, message: "slug must be lowercase"},
		{name: "title", change: func(p *posts.CreatePostParameters) { p.Title = "" }, message: "title is required"},
		{name: "content", change: func(p *posts.CreatePostParameters) { p.Content = "" }, message: "content is required"},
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

	for _, slug := range []string{"ab", "first-post", "日本", "éé", "12", "  "} {
		t.Run("valid slug "+slug, func(t *testing.T) {
			parameters := valid
			parameters.Slug = slug
			parameters.Title = " "
			parameters.Content = "\t"
			if err := parameters.Validate(); err != nil {
				t.Errorf("valid parameters rejected: %v", err)
			}
		})
	}
	valid.Slug = strings.Repeat("a", 200)
	if err := valid.Validate(); err != nil {
		t.Errorf("200-rune slug rejected: %v", err)
	}
	valid.Namespace = strings.Repeat("a", 50)
	if err := valid.Validate(); err != nil {
		t.Errorf("50-rune namespace rejected: %v", err)
	}
	for _, publishedAt := range []*time.Time{nil, new(time.Time)} {
		parameters := valid
		parameters.PublishedAt = publishedAt
		if err := parameters.Validate(); err != nil {
			t.Errorf("publication date %v rejected: %v", publishedAt, err)
		}
	}
}

func TestUpdatePostParametersValidation(t *testing.T) {
	t.Parallel()
	valid := posts.UpdatePostParameters{
		ID:        uuid.MustParse("11111111-1111-4111-8111-111111111111"),
		Namespace: "main",
		Slug:      "first-post",
		Title:     "Title",
		Content:   "Content",
	}
	for _, test := range []struct {
		name    string
		change  func(*posts.UpdatePostParameters)
		message string
	}{
		{name: "ID", change: func(p *posts.UpdatePostParameters) { p.ID = uuid.Nil }, message: "id is required"},
		{name: "namespace", change: func(p *posts.UpdatePostParameters) { p.Namespace = "" }, message: "namespace is required"},
		{name: "long namespace", change: func(p *posts.UpdatePostParameters) { p.Namespace = strings.Repeat("a", 51) }, message: "namespace must be at most 50 characters"},
		{name: "slug", change: func(p *posts.UpdatePostParameters) { p.Slug = "" }, message: "slug must be at least 2 characters"},
		{name: "long slug", change: func(p *posts.UpdatePostParameters) { p.Slug = strings.Repeat("a", 201) }, message: "slug must be at most 200 characters"},
		{name: "uppercase slug", change: func(p *posts.UpdatePostParameters) { p.Slug = "First-post" }, message: "slug must be lowercase"},
		{name: "title", change: func(p *posts.UpdatePostParameters) { p.Title = "" }, message: "title is required"},
		{name: "content", change: func(p *posts.UpdatePostParameters) { p.Content = "" }, message: "content is required"},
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
