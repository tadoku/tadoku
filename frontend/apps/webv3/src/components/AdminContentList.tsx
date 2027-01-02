import { useQuery } from '@tanstack/react-query'
import { Outlet, useNavigate, useRouterState, useSearch } from '@tanstack/react-router'
import { Button, buttonClassName, cn, EmptyState, Pagination, usePaperForm, useStore } from 'paper-ui'
import { ChevronDownIcon, PlusIcon, iconClassName } from 'paper-ui/icons'
import { useId, useState, type ReactNode } from 'react'
import {
  contentHref,
  contentKinds,
  contentListQuery,
  contentNamespacesQuery,
  contentPageSize,
  contentStatus,
  contentStatusLabels,
  formatInstant,
  namespacePattern,
  type ContentKind,
  type ContentStatus,
  type ContentSummary,
} from '../lib/admin-content'
import { stringifySearch } from '../lib/search'
import { AdminListDetail } from './AdminListDetail'
import { AppLink, renderLink } from './router-link'

/** A document's status as a coloured dot, named by its tooltip. Its text goes beside it or in the accessible name. */
export function ContentStatusDot({ status, className }: { status: ContentStatus; className?: string }) {
  return (
    <span
      aria-hidden="true"
      title={contentStatusLabels[status]}
      className={cn(
        'inline-block size-2 shrink-0 rounded-pill',
        status === 'published' ? 'bg-success' : status === 'scheduled' ? 'bg-information' : 'bg-warning',
        className,
      )}
    />
  )
}

/**
 * A namespace's pages or posts, drafts included and newest first as the API lists them, beside the open document or a
 * new one. The namespace and the list's page are in the address of every document.
 */
export function AdminContentList({ kind, namespace, page }: { kind: ContentKind; namespace: string; page: number }) {
  const path = useRouterState({ select: state => state.location.pathname })
  const listPath = contentHref.list(kind, namespace)

  return (
    <AdminListDetail
      open={path !== listPath}
      list={<DocumentList kind={kind} namespace={namespace} page={page} path={path} open={path !== listPath} />}
    >
      <Outlet />
    </AdminListDetail>
  )
}

export function EmptyContentList({ path, plural, total }: { path: string; plural: string; total: number }) {
  if (!total) return <p className="m-0 text-sm text-muted">No {plural.toLowerCase()} in this namespace yet.</p>
  return (
    <EmptyState
      headingLevel={2}
      variant="plain"
      title="This page is past the end of the list"
      actions={<AppLink className="text-link hover:text-link-hover" href={path}>Go to the first page</AppLink>}
    />
  )
}

function DocumentList({ kind, namespace, page, path, open }: {
  kind: ContentKind
  namespace: string
  page: number
  path: string
  open: boolean
}) {
  const { label, plural } = contentKinds[kind]
  const headingId = useId()
  const currentSearch = useSearch({ strict: false })
  const list = useQuery(contentListQuery(kind, namespace, page))
  const pages = list.data?.ok ? Math.ceil(list.data.data.total / contentPageSize) : 0
  // Statuses compare against the server's time at the read, so a refetch after a write shows its outcome.
  const readAt = list.data?.ok ? list.data.data.readAt : 0
  const search = page > 1 ? stringifySearch({ page }) : ''
  // The list's title is the page's while no document is open.
  const Heading = open ? 'h2' : 'h1'

  return (
    <section aria-labelledby={headingId} className="grid min-w-0 content-start gap-5 px-gutter py-frame-top lg:px-4 lg:py-5">
      <ContentNamespacePicker key={namespace} kind={kind} namespace={namespace} />
      <div className="flex items-center justify-between gap-inline">
        <Heading id={headingId} className="m-0 font-display text-section font-bold leading-section">{plural}</Heading>
        <AppLink className={buttonClassName()} href={contentHref.create(kind, namespace)}>
          <PlusIcon className={iconClassName()} />New {label.toLowerCase()}
        </AppLink>
      </div>
      {list.data?.ok === false ? (
        <EmptyState
          headingLevel={2}
          variant="plain"
          title={`${plural} couldn’t be loaded`}
          actions={<Button loading={list.isFetching} onClick={() => void list.refetch()}>Try again</Button>}
        />
      ) : list.data ? (
        <>
          {list.data.data.items.length === 0 ? (
            <EmptyContentList path={path} plural={plural} total={list.data.data.total} />
          ) : (
            <ul aria-label={plural} className="m-0 grid list-none gap-1 p-0 lg:-mx-2">
              {list.data.data.items.map(item => {
                const href = contentHref.item(kind, namespace, item.id)
                return (
                  <li key={item.id}>
                    <DocumentRow item={item} now={readAt} current={path === href} href={`${href}${search}`} />
                  </li>
                )
              })}
            </ul>
          )}
          {pages > 1 && page <= pages ? (
            <Pagination
              label={`${label} pages`}
              totalPages={pages}
              currentPage={page}
              getHref={target => `${path}${stringifySearch({ ...currentSearch, page: target })}`}
              renderLink={renderLink}
              classNames={{ list: 'flex-wrap' }}
            />
          ) : null}
        </>
      ) : null}
    </section>
  )
}

/** A document in the list: its status dot, title, slug and when it last changed. Its status ends its accessible name. */
function DocumentRow({ item, now, current, href }: { item: ContentSummary; now: number; current: boolean; href: string }) {
  const status = contentStatus(item.publishedAt, now)
  return (
    <AppLink
      href={href}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'flex items-start gap-2 px-2 py-2 text-ink no-underline',
        'not-aria-[current=page]:hover:bg-raised aria-[current=page]:bg-action-soft',
      )}
    >
      {/* Centred on the title's line. */}
      <ContentStatusDot status={status} className="mt-2" />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-sm font-semibold">{item.title}</span>
        <span className="truncate text-metadata text-muted">
          {item.slug}{item.updatedAt ? ` · ${formatInstant(item.updatedAt)}` : null}
        </span>
      </span>
      <span className="sr-only">, {contentStatusLabels[status]}</span>
    </AppLink>
  )
}

/** Every namespace that holds this kind of document with how many it holds, read when the list opens. */
function ContentNamespacePicker({ kind, namespace }: { kind: ContentKind; namespace: string }) {
  const { label, plural } = contentKinds[kind]
  const namespaces = useQuery(contentNamespacesQuery(kind))
  const listed = namespaces.data?.ok ? namespaces.data.data : []
  // A namespace without documents isn't listed, but is still the one open.
  const entries = listed.some(entry => entry.namespace === namespace) ? listed : [{ namespace, count: 0 }, ...listed]

  return (
    <NamespacePicker namespace={namespace} listHref={next => contentHref.list(kind, next)}>
      {namespaces.data?.ok === false ? (
        <div className="flex flex-wrap items-center justify-between gap-inline px-2">
          <p className="m-0 text-sm text-muted">Namespaces couldn’t be loaded.</p>
          <Button variant="ghost" loading={namespaces.isFetching} onClick={() => void namespaces.refetch()}>Try again</Button>
        </div>
      ) : (
        <ul aria-label="Namespaces" className="m-0 grid list-none grid-cols-1 gap-1 p-0">
          {entries.map(entry => (
            <li key={entry.namespace}>
              <AppLink
                href={contentHref.list(kind, entry.namespace)}
                aria-current={entry.namespace === namespace ? 'page' : undefined}
                className="flex items-center justify-between gap-3 px-2 py-1 text-sm text-ink no-underline hover:bg-neutral-hover aria-[current=page]:bg-action-soft aria-[current=page]:font-semibold"
              >
                <span className="min-w-0 truncate">{entry.namespace}</span>{' '}
                <span className="text-metadata text-muted">
                  {entry.count}
                  <span className="sr-only"> {(entry.count === 1 ? label : plural).toLowerCase()}</span>
                </span>
              </AppLink>
            </li>
          ))}
        </ul>
      )}
    </NamespacePicker>
  )
}

/**
 * Switches an admin list to another namespace: a button naming the current one opens the `children`, such as the
 * namespaces that hold records, above a form that opens any namespace by name.
 */
export function NamespacePicker({ namespace, listHref, children }: {
  namespace: string
  listHref: (namespace: string) => string
  children?: ReactNode
}) {
  const [open, setOpen] = useState(false)
  const panelId = useId()

  return (
    <div className="grid min-w-0 grid-cols-1 gap-2">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={panelId}
        onClick={() => setOpen(!open)}
        className={cn(buttonClassName({ variant: 'outline' }), 'w-full min-w-0 justify-between')}
      >
        <span className="min-w-0 truncate">Namespace: <strong>{namespace}</strong></span>
        <ChevronDownIcon className={iconClassName('compact')} aria-hidden="true" />
      </button>
      {open ? (
        <div id={panelId} className="grid min-w-0 grid-cols-1 gap-3 border border-rule bg-raised p-2">
          {children}
          <NamespaceForm namespace="" label="Open another namespace" submitLabel="Open" listHref={listHref} />
        </div>
      ) : null}
    </div>
  )
}

/** Opens another namespace's list. */
function NamespaceForm({ namespace, listHref, label = 'Namespace', submitLabel = 'Switch namespace' }: {
  namespace: string
  listHref: (namespace: string) => string
  label?: string
  submitLabel?: string
}) {
  const navigate = useNavigate()
  const form = usePaperForm({
    defaultValues: { namespace },
    onSubmit: ({ value }) => navigate({ href: listHref(value.namespace.trim()) }),
  })
  const pending = useStore(form.store, state => state.isSubmitting)

  return (
    <form.AppForm>
      <form.Form aria-label={label} className="flex flex-wrap items-end gap-inline">
        <form.AppField
          name="namespace"
          validators={{
            onSubmit: ({ value }) => {
              const name = value.trim()
              if (name === '.' || name === '..') return '“.” and “..” are reserved.'
              return namespacePattern.test(name) ? undefined : 'Use 1 to 50 letters, digits, periods, underscores or hyphens.'
            },
          }}
        >
          {field => <field.Input label={label} className="min-w-0 max-w-filter-search-max flex-1" autoCapitalize="off" spellCheck={false} />}
        </form.AppField>
        <Button type="submit" variant="outline" disabled={pending}>{submitLabel}</Button>
      </form.Form>
    </form.AppForm>
  )
}
