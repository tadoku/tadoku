import { useQuery, type UseQueryResult } from '@tanstack/react-query'
import type { ImmersionLeaderboard } from 'api-client'
import { useNavigate } from '@tanstack/react-router'
import { StatusTag, type FilterMenuHandle } from 'paper-ui'
import { useRef, useState, type ReactNode } from 'react'
import { activitySlug } from '../lib/activity'
import { filterCount, filterSections, noFilters, toLogFilters, type ProfileFilters } from '../lib/contest-filters'
import { numberFormat } from '../lib/format'
import { facetsQuery, standingsQuery, type StandingsScope } from '../lib/leaderboard'
import { contestLanguagesQuery } from '../lib/registration'
import type { Read } from '../lib/result'
import { ProfileAppliedFilters, ProfileFilterMenu } from './ContestProfileFilters'
import { AppLink } from './router-link'
import { Standings } from './Standings'

interface StandingsBoardProps {
  scope: StandingsScope
  page: number
  /** The filters in the page's address. */
  filters: ProfileFilters
  /** The board region's accessible name. */
  label: string
  /** The bar's start: the contest title, the year picker or "All time". */
  heading?: ReactNode
  /** Names the unfiltered scope for assistive technology, for example `Official contests in 2026`. */
  caption: string
  /** The board's page under some filters. */
  href: (page: number, filters: ProfileFilters) => string
  /** A participant's profile under the board's filters. */
  profileHref: (userId: string, filters: ProfileFilters) => string
  /** Contest boards count participants out of the whole field; official boards count people. */
  count: 'participants' | 'people'
  empty: { title: string; description?: string }
  /** Ended contests omit tag filters. */
  tags?: boolean
}

/**
 * A board's standings with its filters: the bar with the Filters menu, the applied filters and, once filtered, the
 * markers that keep a filtered rank from passing for the overall ranking: the Filtered label, a link to
 * the unfiltered board, filtered column headings and outlined ranks. The menu's counts load only when it opens, so
 * without JavaScript the Filters form lists only the values already chosen, at 0; filtered links still work.
 */
export function StandingsBoard({ scope, page, filters: requested, label, heading, caption, href, profileHref, count, empty, tags = true }: StandingsBoardProps) {
  const navigate = useNavigate()
  const menu = useRef<FilterMenuHandle>(null)
  // The board whose Filters menu has opened: counts load from then on, and a new year or contest waits for its own.
  const board = JSON.stringify(scope)
  const [openedOn, setOpenedOn] = useState<string>()
  const opened = openedOn === board
  const filters = tags ? requested : { ...requested, tag: [] }
  const filtered = filterCount(filters) > 0
  const query = toLogFilters(filters)
  const standings = useQuery(standingsQuery(scope, page, query))
  const whole = useQuery({ ...standingsQuery(scope, 1), enabled: filtered && count === 'participants' })
  const facets = useQuery({ ...facetsQuery(scope, query), enabled: opened })
  // The unfiltered counts list the values the filters rule out, so they stay in the menu, disabled at 0.
  const wholeFacets = useQuery({ ...facetsQuery(scope, toLogFilters(noFilters)), enabled: opened && filtered })
  const languages = useQuery({ ...contestLanguagesQuery(), enabled: opened || filters.language.length > 0 })

  const result = shown(standings, total => (count === 'people' ? people(total) : `${numberFormat.format(total)} participant${total === 1 ? '' : 's'}`))
  const share = [shown(standings, numberFormat.format), shown(whole, numberFormat.format)]
  const languageList = languages.data?.ok ? languages.data.data : []
  const languageName = (code: string) => languageList.find(language => language.code === code)?.name ?? code
  const breakdown = (read: typeof facets.data) => read?.ok ? {
    languages: read.data.languages.map(item => ({ code: item.code, name: languageName(item.code), score: item.participants })),
    activities: read.data.activities.map(item => ({ id: item.id, name: activityName(activitySlug(item.id) ?? String(item.id)), score: item.participants })),
    tags: read.data.tags.map(item => ({ tag: item.tag, score: item.participants, log_count: item.participants })),
  } : undefined
  const counts = breakdown(facets.data)
  const sections = filterSections(counts, filters, languageList, true, breakdown(wholeFacets.data))
    .filter(section => tags || section.id !== 'tag')
  const change = (next: Partial<ProfileFilters>) => void navigate({ href: href(1, { ...filters, ...next }), resetScroll: false })
  // Links that leave the filters remove themselves, so focus moves to the Filters trigger, which stays and keeps it
  // when the page path changes.
  const focusFilters = () => menu.current?.focus()

  return (
    <section className="min-w-0 border border-rule bg-paper" aria-label={label}>
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2 border-b border-rule px-5 py-2 max-md:px-4">
        <div className="min-w-0">{heading}</div>
        <div className="ms-auto flex items-center gap-2" data-keeps-focus>
          {filtered ? <StatusTag>Filtered</StatusTag> : null}
          <ProfileFilterMenu
            selection="count"
            menu={menu}
            sections={sections}
            action={href(1, noFilters)}
            resultLabel={result}
            onChange={change}
            onOpenChange={open => {
              if (!open) return
              setOpenedOn(board)
              // A failed read isn't kept: opening the menu again asks once more.
              for (const read of filtered ? [facets, wholeFacets, languages] : [facets, languages]) {
                if (read.isError || (read.data && !read.data.ok)) void read.refetch()
              }
            }}
            loading={opened && (facets.isPending || (facets.isFetching && !counts))}
          />
        </div>
      </div>
      <div aria-live="polite" className="flex flex-wrap items-center justify-between gap-x-4 px-5 pt-3 empty:pt-0 max-md:px-4">
        <ProfileAppliedFilters
          filters={filters}
          labels={{ language: languageName, activity: activityName }}
          resultLabel={count === 'people' ? result : share.includes(unavailable) ? unavailable : `${share[0]} of ${share[1]} participants`}
          onChange={change}
          onEmptied={focusFilters}
        />
        {filtered ? (
          <AppLink className="mb-4 text-sm text-link hover:text-link-hover" href={href(1, noFilters)} onClick={focusFilters}>
            Overall standings<span aria-hidden="true"> →</span>
          </AppLink>
        ) : null}
      </div>
      {filters.tag.length ? (
        <p className="mb-3 mt-0 px-5 text-metadata text-muted max-md:px-4">Tag boards overlap: a log tagged manga and book counts in full on both boards, and once on “manga or book”.</p>
      ) : null}
      <Standings
        result={standings.data}
        page={page}
        caption={caption}
        filtered={filtered}
        pageHref={next => href(next, filters)}
        profileHref={userId => profileHref(userId, filters)}
        empty={filtered
          ? { title: 'No one matches these filters', actions: <AppLink className="text-link hover:text-link-hover" href={href(1, noFilters)} onClick={focusFilters}>Clear filters</AppLink> }
          : empty}
        retrying={standings.isFetching}
        onRetry={() => void standings.refetch()}
      />
    </section>
  )
}

const unavailable = 'Unavailable'

/** A board's total, `…` while it loads and Unavailable once its read failed. */
const shown = (read: UseQueryResult<Read<ImmersionLeaderboard>>, format: (total: number) => string) =>
  read.data?.ok ? format(read.data.data.total_size) : read.isPending || read.isFetching ? '…' : unavailable

const people = (total: number) => `${numberFormat.format(total)} ${total === 1 ? 'person' : 'people'}`

const activityName = (slug: string) => slug.charAt(0).toUpperCase() + slug.slice(1)
