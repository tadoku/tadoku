import { Drawer, HeatmapChart, RecentHeatmap, listRows } from 'paper-ui'
import { ChevronRightIcon, iconClassName } from 'paper-ui/icons'
import { useState } from 'react'
import { formatDay, pointsUnit, scoreFormat } from '../lib/format'
import { useLinks } from '../lib/links'
import { activityWeeks } from '../lib/recent-activity'
import { AppLink, renderDayLink } from './router-link'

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
  const [picker, setPicker] = useState<{ days: Day[]; start?: string }>()
  const getHref = (date: string) => links.profileUpdates(userId, date)
  const chart = {
    today,
    getHref,
    renderLink: renderDayLink,
    data: days.map(({ date, score }) => ({ date, value: score, tooltip: `${points(score)} on ${formatDay(date)}` })),
    onDayTap(dates: readonly string[], near?: string) {
      const shown = new Set(dates)
      const visible = days.filter(day => shown.has(day.date)).sort((a, b) => b.date.localeCompare(a.date))
      const start = near && (visible.find(day => day.date <= near) ?? visible.at(-1))?.date
      setPicker({ days: visible, start })
    },
  }
  return (
    <>
      {year === undefined
        ? <RecentHeatmap {...chart} weeks={activityWeeks} className="mt-7" />
        : <HeatmapChart {...chart} year={year} surface={surface} scrolls id={`activity-${userId}-${year}`} />}
      <Drawer placement="bottom" title="Activity by day" open={!!picker} onOpenChange={open => { if (!open) setPicker(undefined) }}>
        <ul className={rows.root()}>
          {picker?.days.map(({ date, score }) => (
            <li key={date} className={rows.item({ className: 'py-0' })}
              ref={date === picker.start ? centerDay : undefined}>
              <AppLink href={getHref(date)} preload={false} className="flex min-h-target items-center gap-3 text-link no-underline hover:underline">
                <span className="grow font-semibold">{formatDay(date)}</span>
                <span className="text-metadata tabular-nums text-muted">{points(score)}</span>
                <ChevronRightIcon className={iconClassName()} aria-hidden="true" />
              </AppLink>
            </li>
          ))}
        </ul>
      </Drawer>
    </>
  )
}
