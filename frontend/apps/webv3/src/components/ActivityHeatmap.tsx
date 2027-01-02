import { useNavigate, useRouter, useRouterState } from '@tanstack/react-router'
import { Drawer, HeatmapChart, RecentHeatmap, listRows } from 'paper-ui'
import { ChevronRightIcon, iconClassName } from 'paper-ui/icons'
import { formatDay, pointsUnit, scoreFormat } from '../lib/format'
import { useLinks } from '../lib/links'
import { activityWeeks, parseActivityDays, recentActivityStart, type ActivityDays } from '../lib/recent-activity'
import { stringifySearch } from '../lib/search'
import { AppLink, renderDayLink } from './router-link'

declare module '@tanstack/react-router' {
  interface HistoryState {
    fromActivityHeatmap?: boolean
  }
}

const rows = listRows()
const centerDay = (item: HTMLLIElement | null) => item?.scrollIntoView({ block: 'center' })
const points = (score: number) => `${scoreFormat.format(score)} ${pointsUnit(score)}`

type Day = { date: string; score: number }

export function ActivityHeatmap({ days, today, userId, year, surface }: {
  days: readonly Day[]
  today: string
  userId: string
  year?: number
  surface?: 'paper' | 'canvas'
}) {
  const links = useLinks()
  const router = useRouter()
  const navigate = useNavigate()
  const selectedDays = useRouterState({ select: state => parseActivityDays(state.location.search.days) })
  const getHref = (date: string) => links.profileUpdates(userId, date)
  const earliest = year === undefined ? recentActivityStart(today, activityWeeks) : `${year}-01-01`
  const latest = year === undefined || `${year}-12-31` > today ? today : `${year}-12-31`
  const visible = days
    .filter(day => day.date >= earliest && day.date <= latest)
    .sort((a, b) => b.date.localeCompare(a.date))
  const start = typeof selectedDays === 'string'
    ? (visible.find(day => day.date <= selectedDays) ?? visible.at(-1))?.date
    : undefined
  const open = Boolean(selectedDays && visible.length)
  const hrefFor = (next: ActivityDays) => {
    const { pathname, search } = router.state.location
    return `${pathname}${stringifySearch({ ...search, days: next })}`
  }
  const chart = {
    today,
    getHref,
    renderLink: renderDayLink,
    data: days.map(({ date, score }) => ({ date, value: score, tooltip: `${points(score)} on ${formatDay(date)}` })),
    onDayTap(dates: readonly string[], near?: string) {
      const shown = new Set(dates)
      const tapped = days.filter(day => shown.has(day.date)).sort((a, b) => b.date.localeCompare(a.date))
      const target = near ? (tapped.find(day => day.date <= near) ?? tapped.at(-1))?.date : undefined
      void navigate({
        href: hrefFor(target ?? true),
        state: { fromActivityHeatmap: true },
        resetScroll: false,
      })
    },
  }
  return (
    <>
      {year === undefined
        ? <RecentHeatmap {...chart} weeks={activityWeeks} className="mt-7" />
        : <HeatmapChart {...chart} year={year} surface={surface} scrolls id={`activity-${userId}-${year}`} />}
      <Drawer
        placement="bottom"
        title="Activity by day"
        open={open}
        onOpenChange={nextOpen => {
          if (nextOpen) return
          if (router.history.location.state.fromActivityHeatmap) router.history.back()
          else void navigate({ href: hrefFor(undefined), replace: true, resetScroll: false })
        }}
      >
        <ul className={rows.root()}>
          {open ? visible.map(({ date, score }) => (
            <li key={date} className={rows.item({ className: 'py-0' })}
              ref={date === start ? centerDay : undefined}>
              <AppLink href={getHref(date)} preload={false} className="flex min-h-target items-center gap-3 text-link no-underline hover:underline">
                <span className="grow font-semibold">{formatDay(date)}</span>
                <span className="text-metadata tabular-nums text-muted">{points(score)}</span>
                <ChevronRightIcon className={iconClassName()} aria-hidden="true" />
              </AppLink>
            </li>
          )) : null}
        </ul>
      </Drawer>
    </>
  )
}
