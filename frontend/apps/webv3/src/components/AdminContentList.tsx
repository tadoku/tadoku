import { useQuery } from '@tanstack/react-query'
import { useStore } from '@tanstack/react-form'
import { useNavigate } from '@tanstack/react-router'
import { Button, EmptyState, PageHeader, Pagination, StatusTag, Table, buttonClassName, usePaperForm, type StatusTagTone } from 'paper-ui'
import { PlusIcon, iconClassName } from 'paper-ui/icons'
import {
  contentHref,
  contentKinds,
  contentListQuery,
  contentPageSize,
  contentStatus,
  formatInstant,
  namespacePattern,
  type ContentKind,
  type ContentStatus,
} from '../lib/admin-content'
import { stringifySearch } from '../lib/search'
import { AppLink, renderLink } from './router-link'

const statusTags: Record<ContentStatus, { label: string; tone: StatusTagTone }> = {
  draft: { label: 'Draft', tone: 'warning' },
  scheduled: { label: 'Scheduled', tone: 'information' },
  published: { label: 'Published', tone: 'success' },
}

/** Whether a document is a draft, scheduled or published at `now`. */
export function ContentStatusTag({ publishedAt, now }: { publishedAt: string | null; now: number }) {
  const status = statusTags[contentStatus(publishedAt, now)]
  return <StatusTag tone={status.tone}>{status.label}</StatusTag>
}

/** A namespace's pages or posts, drafts included, newest first as the API lists them. */
export function AdminContentList({ kind, namespace, page, now }: { kind: ContentKind; namespace: string; page: number; now: number }) {
  const { label, plural } = contentKinds[kind]
  const list = useQuery(contentListQuery(kind, namespace, page))
  const pages = list.data?.ok ? Math.ceil(list.data.data.total / contentPageSize) : 0

  return (
    <div className="grid min-w-0 gap-6">
      <PageHeader
        title={plural}
        className="mb-0"
        actions={(
          <AppLink className={buttonClassName()} href={contentHref.create(kind, namespace)}>
            <PlusIcon className={iconClassName()} />New {label.toLowerCase()}
          </AppLink>
        )}
      />
      <NamespaceForm namespace={namespace} listHref={namespace => contentHref.list(kind, namespace)} />
      {list.data?.ok === false ? (
        <EmptyState
          headingLevel={2}
          title={`${plural} couldn’t be loaded`}
          description="Try loading them again."
          actions={<Button loading={list.isFetching} onClick={() => void list.refetch()}>Try again</Button>}
        />
      ) : list.data ? (
        <>
          <Table
            caption={plural}
            captionVisibility="screen-reader"
            rows={list.data.data.items}
            getRowKey={item => item.id}
            emptyMessage={`No ${plural.toLowerCase()} in this namespace yet.`}
            minWidth="0"
            className="border border-rule bg-paper"
            tableClassName="border-y-0 [&_tbody_tr:last-child>*]:border-b-0"
            columns={[
              {
                id: 'title',
                header: 'Title',
                rowHeader: true,
                cellClassName: 'align-middle wrap-anywhere',
                cell: item => <AppLink className="text-link hover:text-link-hover" href={contentHref.item(kind, namespace, item.id)}>{item.title}</AppLink>,
              },
              { id: 'slug', header: 'Slug', headerClassName: 'max-sm:hidden', cellClassName: 'align-middle wrap-anywhere max-sm:hidden', cell: item => <code>{item.slug}</code> },
              {
                id: 'status',
                header: 'Status',
                cellClassName: 'align-middle',
                cell: item => <ContentStatusTag publishedAt={item.publishedAt} now={now} />,
              },
              { id: 'updated', header: 'Updated', headerClassName: 'max-sm:hidden', cellClassName: 'align-middle max-sm:hidden', cell: item => item.updatedAt ? formatInstant(item.updatedAt) : '–' },
            ]}
          />
          {pages > 1 ? (
            <Pagination
              label={`${label} pages`}
              totalPages={pages}
              currentPage={Math.min(page, pages)}
              getHref={target => `${contentHref.list(kind, namespace)}${stringifySearch({ page: target })}`}
              renderLink={renderLink}
              classNames={{ list: 'flex-wrap' }}
            />
          ) : null}
        </>
      ) : null}
    </div>
  )
}

/** Opens another namespace's list. Namespaces hold lowercase letters, digits and hyphens. */
export function NamespaceForm({ namespace, listHref }: { namespace: string; listHref: (namespace: string) => string }) {
  const navigate = useNavigate()
  const form = usePaperForm({
    defaultValues: { namespace },
    onSubmit: ({ value }) => navigate({ href: listHref(value.namespace.trim()) }),
  })
  const pending = useStore(form.store, state => state.isSubmitting)

  return (
    <form.AppForm>
      <form.Form aria-label="Namespace" className="flex flex-wrap items-end gap-inline">
        <form.AppField
          name="namespace"
          validators={{
            onSubmit: ({ value }) => namespacePattern.test(value.trim()) ? undefined : 'Use lowercase letters, digits and hyphens.',
          }}
        >
          {field => <field.Input label="Namespace" className="min-w-0 max-w-filter-search-max flex-1" autoCapitalize="off" spellCheck={false} />}
        </form.AppField>
        <Button type="submit" variant="outline" disabled={pending}>Switch namespace</Button>
      </form.Form>
    </form.AppForm>
  )
}
