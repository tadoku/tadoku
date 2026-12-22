import { useQuery } from '@tanstack/react-query'
import { Outlet, getRouteApi, useMatch, useNavigate } from '@tanstack/react-router'
import { Button, EmptyState, cn, usePaperForm, type StatusTagTone } from 'paper-ui'
import { MagnifyingGlassIcon, XMarkIcon, iconClassName } from 'paper-ui/icons'
import { useEffect, useRef } from 'react'
import { appFilters, appsHref, appsQuery, type AdminApp, type AppFilter, type AppStatus } from '../lib/admin-apps'
import { countLabel, timeAgo } from '../lib/format'
import { AdminListDetail } from './AdminListDetail'
import { AppLink } from './router-link'

const route = getRouteApi('/admin/apps')

export const statusTags: Record<AppStatus, { label: string; tone: StatusTagTone }> = {
  needs_review: { label: 'Needs review', tone: 'warning' },
  approved: { label: 'Approved', tone: 'success' },
  suspended: { label: 'Suspended', tone: 'danger' },
  rejected: { label: 'Rejected', tone: 'neutral' },
}

/** A status as a list row names it, in its tag's colour. */
const statusText: Record<AppStatus, string> = {
  needs_review: 'text-warning',
  approved: 'text-success',
  suspended: 'text-danger',
  rejected: 'text-muted',
}

const emptyLabels: Record<AppFilter, string> = {
  needs_review: 'No apps need review.',
  approved: 'No approved apps.',
  suspended: 'No suspended apps.',
  rejected: 'No rejected apps.',
  all: 'No apps yet.',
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
  const { today } = route.useLoaderData()
  const apps = useQuery(appsQuery())
  const all = apps.data?.kind === 'found' ? apps.data.data : []
  const query = q.toLowerCase()
  const searched = all.filter(app => !query || app.name.toLowerCase().includes(query) || app.owner.name.toLowerCase().includes(query))
  const current: AppFilter = status ?? 'needs_review'
  const inFilter = (filter: AppFilter) => searched.filter(app => filter === 'all' || app.status === filter)
  // The review queue is first come, first served; every other list is newest first, as the API sends it.
  const shown = current === 'needs_review' ? [...inFilter(current)].reverse() : inFilter(current)
  const counts = apps.data?.kind === 'found' ? Object.fromEntries(appFilters.map(filter => [filter.id, inFilter(filter.id).length])) : undefined
  // The list's title is the page's while no app is open.
  const Heading = selected ? 'h2' : 'h1'

  return (
    <section aria-labelledby="admin-apps-title" className="grid min-w-0 content-start gap-4 px-gutter py-frame-top lg:px-4 lg:py-5">
      <Heading id="admin-apps-title" className="m-0 font-display text-section font-bold leading-section">Applications</Heading>
      <ListControls query={q} status={current} counts={counts} />
      {apps.data && apps.data.kind !== 'found' ? (
        <EmptyState
          headingLevel={2}
          variant="plain"
          title="Applications couldn’t be loaded"
          actions={<Button loading={apps.isFetching} onClick={() => void apps.refetch()}>Try again</Button>}
        />
      ) : shown.length === 0 ? (
        <div className="grid justify-items-start gap-2 text-sm">
          <p className="m-0 text-muted">{!q ? emptyLabels[current] : searched.length ? 'No matches in this status.' : 'No apps match this search.'}</p>
          {q && searched.length ? (
            <AppLink href={appsHref({ status: 'all', q })} className="text-link underline underline-offset-link hover:text-link-hover">
              Show {countLabel(searched.length, 'app')} in all statuses
            </AppLink>
          ) : null}
        </div>
      ) : (
        <ul aria-label="Apps" className="-mx-2 m-0 grid list-none gap-px p-0">
          {shown.map(app => (
            <li key={app.id}>
              <AppRow app={app} today={today} current={app.id === selected} href={appsHref({ status, q }, app.id)} showStatus={current === 'all'} />
            </li>
          ))}
        </ul>
      )}
    </section>
  )
}

/**
 * An app in the list: its name and owner, with how long it has waited while it needs review, or how many use it
 * otherwise. Its status shows only in a list that mixes statuses.
 */
function AppRow({ app, today, current, href, showStatus }: { app: AdminApp; today: string; current: boolean; href: string; showStatus: boolean }) {
  return (
    <AppLink
      href={href}
      aria-current={current ? 'page' : undefined}
      className={cn(
        'grid grid-cols-content-end items-baseline gap-x-3 px-2 py-2 text-ink no-underline',
        'not-aria-[current=page]:hover:bg-raised aria-[current=page]:bg-action-soft',
      )}
    >
      <span className={cn('truncate text-sm font-semibold', !showStatus && 'col-span-2')}>{app.name}</span>
      {showStatus ? <span className={cn('justify-self-end text-metadata font-semibold', statusText[app.status])}>{statusTags[app.status].label}</span> : null}
      <span className="truncate text-metadata text-muted">{app.owner.name}</span>
      <span className="justify-self-end text-metadata tabular-nums text-muted">
        {app.status === 'needs_review' ? <time dateTime={app.createdAt}>{timeAgo(app.createdAt, today)}</time>
          // A rejected app has lost every connection for good.
          : app.status === 'rejected' ? null : countLabel(app.connectedUsers, 'user')}
      </span>
    </AppLink>
  )
}

/**
 * The search field and the status it searches in. Enter searches; the clear button drops the search; choosing a status
 * opens its list at once, searched for what the field holds. A count shows only on a status that holds apps.
 */
function ListControls({ query, status, counts }: { query: string; status: AppFilter; counts: Record<string, number> | undefined }) {
  const navigate = useNavigate()
  const open = (next: { q: string; status: AppFilter }) => navigate({
    to: '/admin/apps',
    search: { ...(next.status === 'needs_review' ? {} : { status: next.status }), ...(next.q.trim() ? { q: next.q.trim() } : {}) },
  })
  const input = useRef<HTMLInputElement>(null)
  const form = usePaperForm({ defaultValues: { q: query, status }, onSubmit: ({ value }) => open(value) })
  // oxlint-disable-next-line paper/no-effect -- Back, Forward and links change the address; the controls follow it.
  useEffect(() => form.reset({ q: query, status }, { keepDefaultValues: true }), [form, query, status])

  return (
    <form.AppForm>
      <form.Form role="search" aria-label="Applications" className="grid gap-2">
        <form.AppField name="q">
          {field => (
            <field.Input
              ref={input}
              label="App name or owner"
              labelVisibility="screen-reader"
              placeholder="Search"
              type="search"
              icon={<MagnifyingGlassIcon className={iconClassName('compact')} />}
              action={field.state.value ? {
                label: 'Clear search',
                icon: <XMarkIcon className={iconClassName('compact')} aria-hidden="true" />,
                onClick: () => {
                  field.handleChange('')
                  input.current?.focus()
                  if (query) void open({ q: '', status })
                },
              } : undefined}
            />
          )}
        </form.AppField>
        <form.AppField name="status" listeners={{ onChange: ({ value, fieldApi }) => void open({ q: fieldApi.form.getFieldValue('q'), status: value }) }}>
          {field => (
            <field.Select
              label="Status"
              labelVisibility="screen-reader"
              options={appFilters.map(filter => ({
                value: filter.id,
                label: counts?.[filter.id] ? `${filter.label} · ${counts[filter.id]}` : filter.label,
              }))}
            />
          )}
        </form.AppField>
      </form.Form>
    </form.AppForm>
  )
}
