import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import { Outlet, useRouterState } from '@tanstack/react-router'
import { Button, EmptyState, Pagination, buttonClassName, cn } from 'paper-ui'
import { PlusIcon, iconClassName } from 'paper-ui/icons'
import { useId, useMemo, useState } from 'react'
import {
  announcementHref,
  announcementListQuery,
  announcementPageSize,
  announcementWindow,
  announcementWindowLabels,
  useWindowClock,
  WindowClock,
  type AdminAnnouncement,
  type AnnouncementPage,
  type AnnouncementWindow,
} from '../lib/admin-announcements'
import { formatInstant, loaderClock } from '../lib/admin-content'
import type { Read } from '../lib/result'
import { stringifySearch } from '../lib/search'
import { EmptyContentList, NamespacePicker } from './AdminContentList'
import { AdminListDetail } from './AdminListDetail'
import { AppLink, renderLink } from './router-link'

const windowDots: Record<AnnouncementWindow, string> = { active: 'bg-success', scheduled: 'bg-information', ended: 'bg-muted' }

/** An announcement's window as a coloured dot, named by its tooltip. Its text goes beside it or in the accessible name. */
export function AnnouncementWindowDot({ state, className }: { state: AnnouncementWindow; className?: string }) {
  return (
    <span
      aria-hidden="true"
      title={announcementWindowLabels[state]}
      className={cn('inline-block size-2 shrink-0 rounded-pill', windowDots[state], className)}
    />
  )
}

/**
 * A namespace's announcements, ended ones included, beside the open announcement or a new one. The namespace and the
 * list's page are in the address of every announcement.
 */
export function AdminAnnouncements({ namespace, page, now: loadedAt }: { namespace: string; page: number; now: number }) {
  const list = useQuery(announcementListQuery(namespace, page))
  const serverTime = list.data?.ok ? Math.max(loadedAt, list.data.data.readAt) : loadedAt
  const [now, setNow] = useState(serverTime)
  // A fresh read can catch up time lost before hydration or while the tab was suspended.
  if (serverTime > now) setNow(serverTime)
  const readClock = useMemo(() => loaderClock(now), [now])
  const path = useRouterState({ select: state => state.location.pathname })
  const open = path !== announcementHref.list(namespace)

  return (
    <WindowClock.Provider value={{ now, readClock, setNow }}>
      <AdminListDetail open={open} list={<AnnouncementList list={list} namespace={namespace} page={page} path={path} open={open} />}>
        <Outlet />
      </AdminListDetail>
    </WindowClock.Provider>
  )
}

function AnnouncementList({ list, namespace, page, path, open }: {
  list: UseQueryResult<Read<AnnouncementPage>>
  namespace: string
  page: number
  path: string
  open: boolean
}) {
  const headingId = useId()
  const pages = list.data?.ok ? Math.ceil(list.data.data.total / announcementPageSize) : 0
  const now = useWindowClock(list.data?.ok ? list.data.data.announcements : [])
  const search = page > 1 ? stringifySearch({ page }) : ''
  // The list's title is the page's while no announcement is open.
  const Heading = open ? 'h2' : 'h1'

  return (
    <section aria-labelledby={headingId} className="grid min-w-0 content-start gap-5 px-gutter py-frame-top lg:px-4 lg:py-5">
      <NamespacePicker key={namespace} namespace={namespace} listHref={announcementHref.list} />
      <div className="flex items-center justify-between gap-inline">
        <Heading id={headingId} className="m-0 font-display text-section font-bold leading-section">Announcements</Heading>
        {/* The list column is too narrow for the whole name beside the heading. */}
        <AppLink className={buttonClassName()} href={announcementHref.create(namespace)}>
          <PlusIcon className={iconClassName()} />New<span className="sr-only"> announcement</span>
        </AppLink>
      </div>
      {list.data?.ok === false ? (
        <EmptyState
          headingLevel={2}
          variant="plain"
          title="Announcements couldn’t be loaded"
          actions={<Button loading={list.isFetching} onClick={() => void list.refetch()}>Try again</Button>}
        />
      ) : list.data ? (
        <>
          {list.data.data.announcements.length === 0 ? (
            <EmptyContentList path={path} plural="Announcements" total={list.data.data.total} />
          ) : (
            <ul aria-label="Announcements" className="m-0 grid list-none gap-1 p-0 lg:-mx-2">
              {list.data.data.announcements.map(announcement => {
                const href = announcementHref.item(namespace, announcement.id)
                return (
                  <li key={announcement.id}>
                    <AnnouncementRow announcement={announcement} now={now} current={path === href} href={`${href}${search}`} />
                  </li>
                )
              })}
            </ul>
          )}
          {pages > 1 && page <= pages ? (
            <Pagination
              label="Announcement pages"
              totalPages={pages}
              currentPage={page}
              getHref={target => `${path}${stringifySearch({ page: target })}`}
              renderLink={renderLink}
              classNames={{ list: 'flex-wrap' }}
            />
          ) : null}
        </>
      ) : null}
    </section>
  )
}

/**
 * An announcement in the list: its window dot, title, and when it starts, ends or ended. Its window ends its
 * accessible name.
 */
function AnnouncementRow({ announcement, now, current, href }: {
  announcement: AdminAnnouncement
  now: number
  current: boolean
  href: string
}) {
  const state = announcementWindow(announcement, now)
  const when = state === 'scheduled' ? `Starts ${formatInstant(announcement.startsAt)}`
    : state === 'active' ? `Ends ${formatInstant(announcement.endsAt)}`
    : `Ended ${formatInstant(announcement.endsAt)}`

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
      <AnnouncementWindowDot state={state} className="mt-2" />
      <span className="grid min-w-0 flex-1">
        <span className="truncate text-sm font-semibold">{announcement.title}</span>
        <span className="truncate text-metadata text-muted">{when}</span>
      </span>
      <span className="sr-only">, {announcementWindowLabels[state]}</span>
    </AppLink>
  )
}
