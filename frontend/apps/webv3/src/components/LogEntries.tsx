import { useRef, type ReactNode } from 'react'
import { Link } from '@tanstack/react-router'
import { EmptyState, Pagination, entryLink, entryList, listFooter, metaLine } from 'paper-ui'
import type { ImmersionLog } from 'api-client'
import { countLabel, formatDate, formatTracking, isNsfw, logDay, logName, numberFormat, pointsUnit, scoreFormat } from '../lib/format'
import { useLinks } from '../lib/links'
import { activityPageSize } from '../lib/profile'
import { ActivityName } from './ActivityName'
import { Avatar } from './Avatar'
import { LogDescription } from './LogDescription'
import { logText } from './log-text'
import { PageNumbers } from './PageTabs'
import { AppLink, renderLink } from './router-link'

function startsDay(log: ImmersionLog, previous: ImmersionLog | undefined) {
  return !previous || logDay(previous.created_at) !== logDay(log.created_at)
}

/** A page of logs, newest first, each opening its detail page, with its count, pagination and empty states. */
export function LogEntries({ logs, total, page, pageHref, localPaging, empty, showParticipant = false, actions }: {
  logs: ImmersionLog[]
  total: number
  page: number
  pageHref: (page: number) => string
  /** A local read keeps the pager in view and marks the page that supplied the rows. */
  localPaging?: { loading: boolean }
  empty: ReactNode
  /** Names each log's learner, for lists that mix learners. */
  showParticipant?: boolean
  /** Controls shown beside each log, such as a moderator's. */
  actions?: (log: ImmersionLog) => ReactNode
}) {
  const destination = useRef<string | null>(null)
  if (logs.length === 0) {
    return total > 0 ? (
      <EmptyState
        variant="plain"
        headingLevel={3}
        title="This page is past the end of the activity"
        description={`This activity has ${countLabel(total, 'log')}.`}
        actions={<Link className="text-link hover:text-link-hover" to={pageHref(1)}>Go to the first page</Link>}
      />
    ) : empty
  }

  const first = (page - 1) * activityPageSize + 1
  const pages = Math.ceil(total / activityPageSize)
  const pager = { label: 'Update pages', totalPages: pages, currentPage: page, getHref: pageHref, classNames: { list: 'flex-wrap' } }

  // Defer the link's scroll reset until its rows arrive. Filter changes keep their scroll position.
  function resetScroll(list: HTMLOListElement | null) {
    if (list && destination.current === pageHref(page)) {
      destination.current = null
      window.scrollTo(0, 0)
    }
  }

  return (
    <>
      <ol ref={localPaging ? resetScroll : undefined} className={entries.root({ className: 'profile-entries' })} aria-label="Activity">
        {logs.map((log, index) => (
          <Entry
            key={log.id}
            log={log}
            showParticipant={showParticipant}
            actions={actions?.(log)}
            firstOfDay={startsDay(log, logs[index - 1])}
          />
        ))}
      </ol>
      {pages > 1 ? (
        <div className={footer.root({ className: 'profile-entries-footer border-t border-rule py-4' })}>
          <p className={footer.summary()}>{numberFormat.format(first)}–{numberFormat.format(first + logs.length - 1)} of {countLabel(total, 'log')}</p>
          {localPaging?.loading ? (
            <nav aria-label={pager.label} className="flex min-h-control items-center gap-4">
              <span role="status">Loading logs…</span>
              <span aria-current="page" aria-label={`Page ${page} of ${pages}`}>Page {page} of {pages}</span>
            </nav>
          ) : localPaging ? (
            <Pagination {...pager} renderLink={props => renderLink({
              ...props,
              preload: false,
              resetScroll: false,
              onClick: event => {
                if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
                destination.current = props.href
              },
            })} />
          ) : <PageNumbers {...pager} />}
        </div>
      ) : null}
    </>
  )
}

const entries = entryList()
const footer = listFooter()

/** A day's first entry shows its date; later entries that day keep it for assistive technology only. */
function Entry({ log, showParticipant, actions, firstOfDay }: {
  log: ImmersionLog
  showParticipant: boolean
  actions: ReactNode
  firstOfDay: boolean
}) {
  const day = logDay(log.created_at)
  const links = useLinks()
  const tracking = formatTracking(log)
  const participant = showParticipant
    ? log.user_display_name
      ? (
        <>
          <Avatar userId={log.user_id} name={log.user_display_name} size="sm" className="me-1.5" />
          <AppLink className="text-ink no-underline hover:text-link hover:underline" href={links.profile(log.user_id)}>{log.user_display_name}</AppLink>
        </>
      )
      : 'Unknown user'
    : null
  const meta = [
    log.language.name,
    <ActivityName activity={log.activity} />,
    tracking || null,
  ].filter(part => part !== null)

  return (
    <li className={entries.item({ className: firstOfDay ? undefined : entries.sameDay() })}>
      <time dateTime={day} className={entries.date({ className: firstOfDay ? undefined : 'sr-only' })}>{formatDate(day)}</time>
      <div className={entries.body()}>
        {participant ? <p className="mb-0.5 mt-0 text-sm font-semibold">{participant}</p> : null}
        <Link className={entryLink({ clamp: true, className: `profile-entry-title ${participant ? 'font-regular' : ''}` })} to="/logs/$logId" params={{ logId: log.id }}>
          {log.description && !isNsfw(log) ? logText(log.description, log.language.code) : logName(log)}
        </Link>
        <p className={metaLine({ className: 'profile-entry-meta flex flex-wrap gap-x-3' })}>
          {meta.map((part, index) => <span key={index} className="whitespace-nowrap">{part}</span>)}
        </p>
        <LogTags tags={log.tags} />
        {log.description && isNsfw(log) ? (
          <p className="mb-0 mt-2.5 max-w-measure-note text-sm leading-170 wrap-anywhere">
            <LogDescription log={{ ...log, description: log.description }} />
          </p>
        ) : null}
      </div>
      {/* Actions sit under the score, so they add no row of their own. */}
      <div className={entries.score({ className: 'grid content-start justify-items-end gap-1' })}>
        <span>{scoreFormat.format(log.score)} <small>{pointsUnit(log.score)}</small></span>
        {actions}
      </div>
    </li>
  )
}

/** Every tag, in the API's order and one style, with the log form's chip; nothing when there are none. */
export function LogTags({ tags }: { tags: string[] }) {
  return tags.length ? (
    <ul className="m-0 mt-2 flex list-none flex-wrap gap-1.5 p-0" aria-label="Tags">
      {tags.map(tag => <li key={tag} className="rounded-chip bg-chip px-1.5 text-fine leading-150 wrap-anywhere">{tag}</li>)}
    </ul>
  ) : null
}
