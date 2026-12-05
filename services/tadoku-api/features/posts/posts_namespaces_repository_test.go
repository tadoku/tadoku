package posts_test

import (
	"reflect"
	"testing"

	"github.com/tadoku/tadoku/services/tadoku-api/features/posts"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/tenant"
	"github.com/tadoku/tadoku/services/tadoku-api/internal/testpostgres"
)

func TestPostsRepositoryListNamespaces(t *testing.T) {
	t.Parallel()
	tenantCtx := tenant.WithKey(t.Context(), tenant.Production())
	db, err := testpostgres.New(tenantCtx)
	if err != nil {
		t.Fatal(err)
	}
	t.Cleanup(func() {
		if err := db.Close(); err != nil {
			t.Error(err)
		}
	})

	other, err := tenant.Parse("e2e/namespaces-other")
	if err != nil {
		t.Fatal(err)
	}
	empty, err := tenant.Parse("e2e/namespaces-empty")
	if err != nil {
		t.Fatal(err)
	}
	_, err = db.Pool.Exec(tenantCtx, `
		insert into tenants (key, kind)
		values
			('e2e/namespaces-other', 'test'),
			('e2e/namespaces-empty', 'test');
		insert into posts (
			tenant, id, namespace, slug, current_content_id, published_at, created_at, updated_at, deleted_at
		)
		values
			('tadoku/prod', '10000000-0000-4000-8000-000000000001', 'main', 'published',
			 '20000000-0000-4000-8000-000000000001', '2026-09-12 11:00:00',
			 '2026-09-12 10:00:00', '2026-09-12 10:00:00', null),
			('tadoku/prod', '10000000-0000-4000-8000-000000000002', 'main', 'draft',
			 '20000000-0000-4000-8000-000000000002', null,
			 '2026-09-12 10:00:00', '2026-09-12 10:00:00', null),
			('tadoku/prod', '10000000-0000-4000-8000-000000000003', 'main', 'scheduled',
			 '20000000-0000-4000-8000-000000000003', '2099-01-01 00:00:00',
			 '2026-09-12 10:00:00', '2026-09-12 10:00:00', null),
			('tadoku/prod', '10000000-0000-4000-8000-000000000004', 'main', 'deleted',
			 '20000000-0000-4000-8000-000000000004', '2026-09-12 11:00:00',
			 '2026-09-12 10:00:00', '2026-09-12 10:00:00', '2026-09-12 11:30:00'),
			('tadoku/prod', '10000000-0000-4000-8000-000000000005', 'Blog', 'draft',
			 '20000000-0000-4000-8000-000000000005', null,
			 '2026-09-12 10:00:00', '2026-09-12 10:00:00', null),
			('tadoku/prod', '10000000-0000-4000-8000-000000000006', 'gone', 'deleted',
			 '20000000-0000-4000-8000-000000000006', null,
			 '2026-09-12 10:00:00', '2026-09-12 10:00:00', '2026-09-12 11:30:00'),
			('tadoku/prod', '10000000-0000-4000-8000-000000000007', 'orphan', 'missing-content',
			 '20000000-0000-4000-8000-000000000007', null,
			 '2026-09-12 10:00:00', '2026-09-12 10:00:00', null),
			('e2e/namespaces-other', '10000000-0000-4000-8000-000000000008', 'branch', 'published',
			 '20000000-0000-4000-8000-000000000008', '2026-09-12 11:00:00',
			 '2026-09-12 10:00:00', '2026-09-12 10:00:00', null);
		insert into posts_content (tenant, id, post_id, title, content, created_at)
		values
			('tadoku/prod', '20000000-0000-4000-8000-000000000001', '10000000-0000-4000-8000-000000000001',
			 'Published', 'Published', '2026-09-12 10:00:00'),
			('tadoku/prod', '20000000-0000-4000-8000-000000000002', '10000000-0000-4000-8000-000000000002',
			 'Draft', 'Draft', '2026-09-12 10:00:00'),
			('tadoku/prod', '20000000-0000-4000-8000-000000000003', '10000000-0000-4000-8000-000000000003',
			 'Scheduled', 'Scheduled', '2026-09-12 10:00:00'),
			('tadoku/prod', '20000000-0000-4000-8000-000000000004', '10000000-0000-4000-8000-000000000004',
			 'Deleted', 'Deleted', '2026-09-12 10:00:00'),
			('tadoku/prod', '20000000-0000-4000-8000-000000000005', '10000000-0000-4000-8000-000000000005',
			 'Blog draft', 'Blog draft', '2026-09-12 10:00:00'),
			('tadoku/prod', '20000000-0000-4000-8000-000000000006', '10000000-0000-4000-8000-000000000006',
			 'Gone', 'Gone', '2026-09-12 10:00:00'),
			('e2e/namespaces-other', '20000000-0000-4000-8000-000000000008', '10000000-0000-4000-8000-000000000008',
			 'Branch', 'Branch', '2026-09-12 10:00:00')`)
	if err != nil {
		t.Fatal(err)
	}
	repository := posts.NewPostsRepository(db.AppPool)

	tests := []struct {
		name string
		key  tenant.Key
		want []posts.NamespaceCount
	}{
		{
			name: "production",
			key:  tenant.Production(),
			want: []posts.NamespaceCount{
				{Namespace: "Blog", Count: 1},
				{Namespace: "main", Count: 3},
			},
		},
		{
			name: "other tenant",
			key:  other,
			want: []posts.NamespaceCount{{Namespace: "branch", Count: 1}},
		},
		{
			name: "empty tenant",
			key:  empty,
			want: []posts.NamespaceCount{},
		},
	}
	for _, test := range tests {
		got, err := repository.ListNamespaces(tenant.WithKey(t.Context(), test.key))

		if err != nil {
			t.Fatalf("%s: %v", test.name, err)
		}
		if !reflect.DeepEqual(got, test.want) {
			t.Errorf("%s: namespaces=%+v, want %+v", test.name, got, test.want)
		}
	}
}
