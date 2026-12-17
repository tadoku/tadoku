import { useQuery } from '@tanstack/react-query'
import { Outlet, getRouteApi, useMatch, useNavigate } from '@tanstack/react-router'
import { Button, EmptyState, StatusTag, buttonClassName, cn, usePaperForm, type StatusTagTone } from 'paper-ui'
import { MagnifyingGlassIcon, XMarkIcon, iconClassName } from 'paper-ui/icons'
import { appFilters, appsHref, appsQuery, connectedLabel, permissions, type AdminApp, type AppFilter, type AppStatus } from '../lib/admin-apps'
import { formatDate } from '../lib/format'
import { AdminListDetail } from './AdminListDetail'
import { AppLink } from './router-link'

const route = getRouteApi('/admin/apps')

export const statusTags: Record<AppStatus, { label: string; tone: StatusTagTone }> = {
  needs_review: { label: 'Needs review', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  suspended: { label: 'Suspended', tone: 'danger' },
  rejected: { label: 'Rejected', tone: 'neutral' },
}

/** Every OAuth app, filtered by status and searched by app or owner name, beside the open one. */
export function AdminApps() {
  const selected = useMatch({ from: '/admin/apps/$id', shouldThrow: false })?.params.id

  return (
    <AdminListDetail open={selected !== undefined} list={<AppList selected={selected} />}>
      <Outlet />
    </AdminListDetail>
  )
}

function AppList({ selected }: { selected: string | undefined }) {
  const { status, q = '' } = route.useSearch()
  const apps = useQuery(appsQuery())
  const all = apps.data?.kind === 'found' ? apps.data.data : []
  const query = q.toLowerCase()
  const searched = all.filter(app => !query || app.name.toLowerCase().includes(query) || app.owner.name.toLowerCase().includes(query))
  const current: AppFilter = status ?? 'needs_review'
  const inFilter = (filter: AppFilter) => searched.filter(app => filter === 'all' || app.status === filter)
  const shown = inFilter(current)
  // The list's title is the page's while no app is open.
  const Heading = selected ? 'h2' : 'h1'

  return (
    <section aria-labelledby="admin-apps-title" className="grid min-w-0 content-start gap-5 px-gutter py-frame-top lg:px-4 lg:py-5">
      <Heading id="admin-apps-title" className="m-0 font-display text-section font-bold leading-section">Applications</Heading>
      <SearchForm key={q} query={q} status={status} />
      <nav aria-label="Status">
        <ul className="m-0 flex list-none flex-wrap gap-2 p-0">
          {appFilters.map(filter => (
            <li key={filter.id}>
              <AppLink
                href={appsHref({ status: filter.id === 'needs_review' ? undefined : filter.id, q })}
                aria-current={filter.id === current ? 'page' : undefined}
                className={buttonClassName({ variant: filter.id === current ? 'default' : 'outline' })}
              >
                {apps.data?.kind === 'found' ? `${filter.label} · ${inFilter(filter.id).length}` : filter.label}
              </AppLink>
            </li>
          ))}
        </ul>
      </nav>
      {apps.data && apps.data.kind !== 'found' ? (
        <EmptyState
          headingLevel={2}
          variant="plain"
          title="Applications couldn’t be loaded"
          actions={<Button loading={apps.isFetching} onClick={() => void apps.refetch()}>Try again</Button>}
        />
      ) : shown.length === 0 ? (
        <p className="m-0 text-sm text-muted">{q ? 'No apps match this search.' : 'No apps here.'}</p>
      ) : (
        <ul aria-label="Apps" className="-mx-2 m-0 grid list-none gap-1 p-0">
          {shown.map(app => (
            <li key={app.id}>
              <AppRow app={app} current={app.id === selected} href={appsHref({ status, q }, app.id)} showStatus={current === 'all'} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/** An app in the list: its name and owner, its permissions, and when it was created and how many use it. */
function AppRow({ app, current, href, showStatus }: { app: AdminApp; current: boolean; href: string; showStatus: boolean }) {
  return (
    <AppLink
      href={href}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'grid gap-0.5 px-2 py-2 text-ink no-underline',
        'not-aria-[current=page]:hover:bg-raised aria-[current=page]:bg-action-soft',
      )}
    >
      <span className="flex min-w-0 items-baseline justify-between gap-3">
        <span className="truncate text-sm font-semibold">{app.name}</span>
        {showStatus ? <StatusTag tone={statusTags[app.status].tone}>{statusTags[app.status].label}</StatusTag> : null}
      </span>
      <span className="truncate text-metadata text-muted">by {app.owner.name}</span>
      <span className="text-metadata text-muted">{permissions(app.scopes).join(' · ')}</span>
      <span className="text-metadata text-muted">{formatDate(app.createdAt.slice(0, 10))} · {connectedLabel(app)}</span>
    </AppLink>
  )
}

/** The search field: Enter searches within the current filter, and its clear button drops the search. */
function SearchForm({ query, status }: { query: string; status: Exclude<AppFilter, 'needs_review'> | undefined }) {
  const navigate = useNavigate()
  const searchFor = (value: string) => navigate({ to: '/admin/apps', search: { ...(status ? { status } : {}), ...(value.trim() ? { q: value.trim() } : {}) } })
  const form = usePaperForm({ defaultValues: { q: query }, onSubmit: ({ value }) => searchFor(value.q) })

  return (
    <form.AppForm>
      <form.Form role="search" aria-label="Applications">
        <form.AppField name="q">
          {field => (
            <field.Input
              label="App name or owner"
              labelVisibility="screen-reader"
              placeholder="App name or owner"
              type="search"
              icon={<MagnifyingGlassIcon className={iconClassName('compact')} />}
              action={field.state.value ? {
                label: 'Clear search',
                icon: <XMarkIcon className={iconClassName('compact')} aria-hidden="true" />,
                onClick: () => {
                  field.handleChange('')
                  if (query) void searchFor('')
                },
              } : undefined}
            />
          )}
        </form.AppField>
      </form.Form>
    </form.AppForm>
  )
}
