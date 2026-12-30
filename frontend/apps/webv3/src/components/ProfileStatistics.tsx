import { useQuery } from '@tanstack/react-query'
import { useHydrated, useNavigate, useRouterState } from '@tanstack/react-router'
import type { ImmersionProfileSummary as Summary } from 'api-client'
import { ActionMenu, buttonClassName, EmptyState, entryLink, listRows, metaLine, Pagination, SectionHeading, StackedBarChart, StatGrid, StatusTag, type FilterMenuHandle } from 'paper-ui'
import { useRef } from 'react'
import { activityColor, activityTone } from '../lib/activity'
import { filterCount, filterSections, noFilters, parseFilters, toLogFilters, type ProfileFilters } from '../lib/contest-filters'
import { countLabel, formatDate, formatPeriod, numberFormat, scoreFormat } from '../lib/format'
import { useLinks } from '../lib/links'
import { contestPageSize, profileSummaryQuery, type ContestHistory, type ProfileStatistics as Statistics } from '../lib/profile'
import { firstPossibleLogYear } from '../lib/recent-activity'
import type { Read } from '../lib/result'
import { stringifySearch } from '../lib/search'
import { ActivityCalendar } from './ActivityCalendar'
import { Breakdown, TagBreakdown } from './Breakdown'
import { FilterLimitErrors, ProfileFilterMenu } from './ContestProfileFilters'
import { ProfileHeader } from './ProfileHeader'
import { PageTabs } from './PageTabs'
import { AppLink, renderLink } from './router-link'

type Found = Extract<Statistics, { status: 'found' }>
type Period = number | 'all'
const rows = listRows()

export function ProfileStatistics({ statistics, year, page, owner, filters }: {
  statistics: Found
  year: Period
  page: number
  owner: boolean
  filters: ProfileFilters
}) {
  const { profile, activity, contests, today } = statistics
  const links = useLinks()
  const navigate = useNavigate()
  const menu = useRef<FilterMenuHandle>(null)
  const filtered = filterCount(filters) > 0
  const scope = { userId: profile.id, year }
  const summary = useQuery(profileSummaryQuery({ ...scope, filters: toLogFilters(filters) })).data
  const unfiltered = useQuery(profileSummaryQuery({ ...scope, filters: toLogFilters(noFilters) })).data
  const data = summary?.ok ? summary.data : undefined
  const whole = unfiltered?.ok ? unfiltered.data : undefined
  const path = `${links.profile(profile.id)}/${year}`
  // A second tick builds on the pending selection.
  const { pathname, search } = useRouterState({ select: state => state.location })
  const [chosenPath, chosen] = pathname.startsWith(links.profile(profile.id)) ? [pathname, parseFilters(search)] : [path, filters]
  const segment = chosenPath.split('/').at(-1)
  const chosenYear = segment === 'all' ? 'all' : Number(segment) || year
  const loading = chosenYear !== year || stringifySearch(chosen) !== stringifySearch(filters)
  const change = (next: Partial<ProfileFilters>) => void navigate({
    to: chosenPath,
    search: { ...chosen, ...next },
    resetScroll: false,
  })
  const sections = filterSections(data, chosen, whole?.languages ?? data?.languages ?? [], true, whole)
    .sort((a, b) => Number(b.id === 'activity') - Number(a.id === 'activity'))
  const labels = sections.flatMap(section => section.selected.map(value => {
    const label = section.values.find(item => item.value === value)?.label ?? value
    return section.id === 'tag' ? `#${label}` : label
  }))
  const empty = data?.log_count === 0
  const calendar = !filtered && activity?.ok ? activity.data : data && { total_updates: data.log_count, scores: data.days }

  return (
    <div>
      <ProfileHeader profile={profile} owner={owner} view="overview" overviewHref={path + stringifySearch(filters)} />
      <section className="mt-7 border border-rule bg-paper max-tablet:mt-4" aria-labelledby="profile-year-heading">
        <h2 id="profile-year-heading" className="sr-only">{profile.display_name}’s activity {year === 'all' ? 'over all time' : `in ${year}`}</h2>
        <div className="flex items-center justify-between gap-3 border-b border-rule px-5 max-tablet:px-2">
          <Periods statistics={statistics} year={chosenYear} filters={chosen} />
          <ProfileFilterMenu
            menu={menu}
            sections={sections}
            selection={labels}
            action={path}
            resultLabel={loading ? '…' : data ? countLabel(data.log_count, 'log') : 'Unavailable'}
            onChange={change}
          />
        </div>
        <div className="p-8 max-tablet:p-4">
          <FilterLimitErrors filters={filters} className="mb-6" />
          {empty ? (
            <EmptyState
              variant="plain"
              headingLevel={3}
              title={filtered ? 'No logs match these filters' : year === 'all' ? 'No activity recorded' : `No activity recorded in ${year}`}
              actions={filtered ? <AppLink className={buttonClassName({ variant: 'outline' })} href={path} onClick={() => menu.current?.focus()}>Clear filters</AppLink>
                : owner ? <AppLink className={buttonClassName()} href={links.logs}>Log activity</AppLink> : null}
            />
          ) : (
            <>
              {data ? <Figures data={data} whole={filtered ? whole : undefined} year={year} /> : (
                <p role="status">Could not load this summary. Try reloading this page.</p>
              )}
              {year === 'all' ? data && <HistoryChart data={data} start={whole?.months[0]?.date} today={today} /> : calendar && (
                <>
                  <SectionHeading level={3} id="profile-rhythm-heading" title={`Daily activity in ${year}`} classNames={{ title: 'font-display text-heading leading-section' }} />
                  <ActivityCalendar userId={profile.id} year={year} today={today} activity={calendar} labelledBy="profile-rhythm-heading" />
                </>
              )}
            </>
          )}
        </div>
      </section>
      {!empty && summary?.ok ? (
        <div className="mt-10 grid grid-cols-halves gap-x-12 gap-y-10 max-tablet:grid-cols-single *:min-w-0 [&_h2]:text-heading [&_h2]:leading-section">
          <div className="col-span-full tablet:order-last">
            <TagBreakdown id="profile-tags" title="Score by tag" section={summary}
              items={s => s.tags.map(item => ({ label: item.tag, score: item.score, logs: item.log_count }))} empty="No tagged logs." />
          </div>
          <Breakdown id="profile-activities" title="Score by activity" section={summary} items={s => s.activities.map(item => ({ label: item.name, score: item.score, fill: activityTone(item.id).fill }))} empty="No scores recorded." />
          <Breakdown id="profile-languages" title="Score by language" section={summary} items={s => s.languages.map(item => ({ label: item.name, score: item.score }))} empty="No scores recorded." />
        </div>
      ) : null}
      {year !== 'all' && contests ? (
        <div className="mt-10">
          <ContestHistorySection history={contests} userId={profile.id} year={year} page={page} filters={filters} />
        </div>
      ) : null}
    </div>
  )
}

function Periods({ statistics, year, filters }: { statistics: Found; year: Period; filters: ProfileFilters }) {
  const navigate = useNavigate()
  const hydrated = useHydrated()
  const first = firstPossibleLogYear(statistics.profile.created_at)
  const current = Number(statistics.today.slice(0, 4))
  const years = Array.from({ length: current - first + 1 }, (_, index) => current - index)
  if (year !== 'all' && !years.includes(year)) years.push(year)
  const periods: Period[] = ['all', ...years.sort((a, b) => b - a)]
  const label = (target: Period) => target === 'all' ? 'All time' : String(target)
  const items = periods.map(target => {
    const to = `/profile/${statistics.profile.id}/statistics/${target}`
    return {
      id: String(target), label: label(target), current: target === year,
      href: to + stringifySearch(filters),
      to,
    }
  })
  return (
    <>
      <PageTabs label="Statistics period" className={hydrated ? 'min-w-0 flex-1 max-tablet:hidden' : 'min-w-0 flex-1'}
        classNames={{ list: 'shadow-none' }} links={items} />
      {hydrated ? <div className="flex-none tablet:hidden"><ActionMenu label={label(year)} triggerVariant="ghost" items={items.map(item => ({ ...item, onSelect: () => void navigate({ to: item.to, search: filters }) }))} /></div> : null}
    </>
  )
}

function firstMonth(data: Summary) {
  const [month] = data.months
  if (!month) throw new Error('An activity summary with logs must include a month')
  return month.date
}

function Figures({ data, whole, year }: { data: Summary; whole?: Summary; year: Period }) {
  const { score, active_days: days, best_day: best } = data
  const share = whole?.score ? score / whole.score * 100 : 0
  const detail = whole ? `${share > 0 && share < 1 ? 'under 1' : Math.round(share)}% of ${scoreFormat.format(whole.score)}`
    : year === 'all' ? `since ${firstMonth(data).slice(0, 4)}` : undefined
  return (
    <StatGrid
      className="mb-8 max-tablet:grid-cols-thirds max-tablet:gap-3 max-tablet:[&>:first-child]:col-span-full max-tablet:[&_dd]:text-lg max-tablet:[&>:first-child_dd]:text-hero"
      stats={[
        { label: 'Score', value: scoreFormat.format(score), detail },
        { label: 'Active days', value: numberFormat.format(days), detail: days ? <span className="max-tablet:hidden">{scoreFormat.format(score / days)} per active day</span> : undefined },
        { label: 'Logs', value: numberFormat.format(data.log_count), unit: whole ? ` of ${numberFormat.format(whole.log_count)}` : undefined },
        { label: 'Best day', value: best ? scoreFormat.format(best.score) : '–', detail: best ? formatDate(best.date) : undefined },
      ]}
    />
  )
}

function HistoryChart({ data, start, today }: { data: Summary; start?: string; today: string }) {
  const series = data.activities.map(item => ({ id: String(item.id), label: item.name, color: activityColor(item.id) }))
  return (['month', 'year'] as const).map(interval => {
    const monthly = interval === 'month'
    const label = monthly ? 'Points per month by activity' : 'Points per year'
    const buckets = new Map<string, Record<string, number>>()
    for (const { date, activity_id, score } of monthly ? data.months : data.years) {
      buckets.set(date, { ...buckets.get(date), [activity_id]: score })
    }
    return (
      <div key={interval} className={monthly ? 'max-tablet:hidden' : 'tablet:hidden'}>
        <SectionHeading level={3} title={label} classNames={{ title: 'font-display text-heading leading-section' }} />
        <StackedBarChart
          interval={interval}
          layout={monthly ? 'desktop' : 'phone'}
          start={`${(start ?? firstMonth(data)).slice(0, 4)}-01-01`}
          end={today}
          days={[...buckets].map(([date, values]) => ({ date, values }))}
          series={series}
          runningTotal={monthly}
          label={label}
          description={`${scoreFormat.format(data.score)} points over ${countLabel(data.active_days, 'active day')}.`}
        />
      </div>
    )
  })
}

function ContestHistorySection({ history, userId, year, page, filters }: {
  history: Read<ContestHistory>
  userId: string
  year: number
  page: number
  filters: ProfileFilters
}) {
  const links = useLinks()
  const requested = useRouterState({ select: state => state.location.pathname === `${links.profile(userId)}/${year}` ? state.location.search.contests : undefined })
  const pageHref = (target: number) => `${links.profile(userId)}/${year}${stringifySearch({ ...filters, contests: target })}#profile-contests`
  const pages = history.ok ? Math.ceil(history.data.total / contestPageSize) : 0

  return (
    <section aria-labelledby="profile-contests">
      <SectionHeading level={2} id="profile-contests" title="Contests" classNames={{ title: 'scroll-mt-5' }} />
      {!history.ok ? <p className="mb-0 mt-2 text-metadata leading-160 text-muted">Could not retrieve contests.</p> : history.data.contests.length ? (
        <ul className={rows.root()}>
          {history.data.contests.map(contest => (
            <li key={contest.id} className={rows.item()}>
              <span className="flex flex-wrap items-center gap-x-3 gap-y-1">
                <AppLink className={entryLink({ className: 'profile-entry-title' })} href={links.contestProfile(contest.id, userId)}>{contest.title}</AppLink>
                {contest.private ? <StatusTag>Unlisted</StatusTag> : null}
              </span>
              <span className={metaLine({ className: 'profile-entry-meta' })}>{[formatPeriod(contest), ...contest.languages].join(' · ')}</span>
            </li>
          ))}
        </ul>
      ) : history.data.total > 0 ? (
        <EmptyState
          variant="plain"
          headingLevel={3}
          title="This page is past the end of the list"
          description={`The list has ${countLabel(history.data.total, 'contest')}.`}
          actions={<AppLink className="text-link hover:text-link-hover" href={pageHref(1)}>Go to the first page</AppLink>}
        />
      ) : <p className="mb-0 mt-2 text-metadata leading-160 text-muted">No contests in {year}.</p>}
      {pages > 1 && page <= pages ? (
        <Pagination
          className="mt-5"
          label="Contest pages"
          totalPages={pages}
          currentPage={typeof requested === 'number' && Number.isInteger(requested) && requested > 0 && requested <= pages ? requested : page}
          getHref={pageHref}
          renderLink={renderLink}
        />
      ) : null}
    </section>
  )
}
