import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useRouterState } from '@tanstack/react-router'
import { Button, EmptyState, Flash, Pagination, SectionHeading, Surface, cn, listFooter } from 'paper-ui'
import { CheckCircleIcon, DocumentTextIcon, PencilSquareIcon, TrashIcon, TrophyIcon, XCircleIcon, iconClassName } from 'paper-ui/icons'
import type { ComponentType, ReactNode, SVGProps } from 'react'
import { auditEventsPageSize, userAuditEventsQuery, type AuditCategory, type AuditEvent, type AuditUser } from '../lib/admin-users'
import { countLabel, numberFormat, utcMinute } from '../lib/format'
import { stringifySearch } from '../lib/search'
import { UserTabFilters } from './AdminUserFilters'
import { LiveStatus } from './StatusViews'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/users')

const categories: { id: AuditCategory; label: string; empty: string }[] = [
  { id: 'all', label: 'All', empty: 'No events.' },
  { id: 'bans', label: 'Bans', empty: 'No bans or unbans.' },
  { id: 'deletion', label: 'Deletion', empty: 'No deletion requests.' },
]

/**
 * The Audit log tab: one timeline of the moderation actions on a user and by them, newest first, each with what
 * happened, who did it, its UTC time and the reason as a quote. An action on someone else names and links them.
 */
export function AdminUserAudit({ id, category, page }: { id: string; category: AuditCategory; page: number }) {
  const { q, page: listPage } = route.useSearch()
  const pathname = useRouterState({ select: state => state.location.pathname })
  const events = useQuery(userAuditEventsQuery(id, category, page))
  const listSearch = { ...(q ? { q } : {}), ...(listPage ? { page: listPage } : {}) }
  const pageHref = (target: number) => `${pathname}${stringifySearch({
    ...listSearch,
    ...(category === 'all' ? {} : { filter: category }),
    ...(target > 1 ? { tabPage: target } : {}),
  })}`
  const userHref = (userId: string) => `/admin/users/${userId}${stringifySearch(listSearch)}`
  const data = events.data?.ok ? events.data.data : undefined
  // The page before stays while another loads; another category's rows would sit under the wrong pill.
  const shown = data?.category === category ? data : undefined
  const current = categories.find(item => item.id === category)!
  const failed = events.isError || events.data?.ok === false
  const loading = !failed && !shown

  return (
    <>
      <UserTabFilters
        label="Audit log filters"
        current={category}
        filters={categories.map(item => ({ id: item.id, label: item.label, count: data?.counts[item.id] }))}
      />
      <Surface as="section" aria-labelledby="admin-user-audit" className="grid gap-4 p-record-inset">
        <SectionHeading level={2} id="admin-user-audit" title="Audit log" />
        <LiveStatus message={loading ? 'Loading the audit log' : undefined} />
        {failed ? (
          <Flash
            variant="danger"
            action={<Button variant="outline" loading={events.isFetching} onClick={() => void events.refetch()}>Try again</Button>}
          >
            Couldn’t load this user’s audit log.
          </Flash>
        ) : !shown ? (
          <div aria-busy="true">
            <ol aria-label="Audit events" className="m-0 grid list-none divide-y divide-rule border-y border-rule p-0">
              {[1, 2, 3].map(index => (
                <li key={index} className="grid gap-2 py-3">
                  <span aria-hidden="true" className="block h-3 w-32 rounded-pill bg-rule" />
                  <span aria-hidden="true" className="block h-3 w-48 rounded-pill bg-rule" />
                </li>
              ))}
            </ol>
          </div>
        ) : shown.events.length > 0 ? (
          <>
            <ol aria-label="Audit events" className="m-0 grid list-none divide-y divide-rule border-y border-rule p-0">
              {shown.events.map(event => <Entry key={event.id} event={event} userId={id} userHref={userHref} />)}
            </ol>
            <Pager page={shown.page} shown={shown.events.length} total={shown.total} pageHref={pageHref} />
          </>
        ) : shown.page > 1 ? (
          <EmptyState
            headingLevel={3}
            title="This page is past the end of the audit log"
            description={`This ${category === 'all' ? 'user' : 'filter'} has ${countLabel(shown.total, 'event')}.`}
            actions={<AppLink href={pageHref(1)} className="text-link hover:text-link-hover">Back to first page</AppLink>}
          />
        ) : (
          <EmptyState headingLevel={3} title={current.empty} />
        )}
      </Surface>
    </>
  )
}

type Icon = ComponentType<SVGProps<SVGSVGElement>>

/** Each action's icon and wording; `other` names the user it was taken on when that isn't the open user. */
const actions: Record<AuditEvent['action'], { icon: Icon; own: string; other: (name: ReactNode) => ReactNode }> = {
  ban_user: { icon: XCircleIcon, own: 'Banned', other: name => <>Banned {name}</> },
  unban_user: { icon: CheckCircleIcon, own: 'Unbanned', other: name => <>Unbanned {name}</> },
  request_account_deletion: {
    icon: TrashIcon,
    own: 'Requested account deletion',
    other: name => <>Requested the deletion of {name}’s account</>,
  },
  detach_log: {
    icon: TrophyIcon,
    own: 'Log detached from a contest',
    other: name => <>Detached {name}’s log from a contest</>,
  },
  correct_log: {
    icon: PencilSquareIcon,
    own: 'Contest log corrected',
    other: name => <>Corrected {name}’s contest log</>,
  },
  read_email: { icon: DocumentTextIcon, own: 'Read a sent email', other: name => <>Read an email sent to {name}</> },
  rename_user: { icon: PencilSquareIcon, own: 'Display name changed', other: name => <>Changed {name}’s display name</> },
}

function Entry({ event, userId, userHref }: { event: AuditEvent; userId: string; userHref: (id: string) => string }) {
  const action = actions[event.action]
  const name = (user: AuditUser) => <UserName user={user} userId={userId} userHref={userHref} />
  return (
    <li className="grid grid-cols-icon-content gap-x-3 gap-y-1 py-3 wrap-anywhere">
      <action.icon
        aria-hidden="true"
        className={iconClassName('default', cn(
          'row-span-2 mt-0.5 text-muted',
          (event.action === 'ban_user' || event.action === 'request_account_deletion') && 'text-danger',
          event.action === 'unban_user' && 'text-success',
        ))}
      />
      <span className="font-semibold">
        {event.subject && event.subject.id !== userId ? action.other(name(event.subject)) : action.own}
      </span>
      <span className="text-metadata text-muted">
        by {name(event.actor)} · <time dateTime={event.occurredAt}>{utcMinute(event.occurredAt)}</time>
      </span>
      {event.rename ? (
        <span className="col-start-2 text-sm">
          From <q>{event.rename.from}</q> to <q>{event.rename.to}</q>
        </span>
      ) : null}
      {event.reason ? (
        <blockquote className="col-start-2 m-0 mt-1 border-s-edge border-rule ps-3 text-sm whitespace-pre-line text-muted">{event.reason}</blockquote>
      ) : null}
    </li>
  )
}

/** Another user links to their page; the open user and a deleted one are plain text. */
function UserName({ user, userId, userHref }: { user: AuditUser; userId: string; userHref: (id: string) => string }) {
  if (user.name === null) return <>a deleted user</>
  const name = user.name || 'No name'
  if (user.id === userId) return <>{name}</>
  return <AppLink href={userHref(user.id)} className="text-link hover:text-link-hover">{name}</AppLink>
}

function Pager({ page, shown, total, pageHref }: { page: number; shown: number; total: number; pageHref: (page: number) => string }) {
  const first = (page - 1) * auditEventsPageSize + 1
  const pages = Math.ceil(total / auditEventsPageSize)
  const footer = listFooter()
  return (
    <div className={footer.root()}>
      <p className={footer.summary()}>{numberFormat.format(first)}–{numberFormat.format(first + shown - 1)} of {countLabel(total, 'event')}</p>
      {pages > 1 ? <Pagination label="Audit log pages" totalPages={pages} currentPage={page} getHref={pageHref} renderLink={renderLink} compact /> : null}
    </div>
  )
}
