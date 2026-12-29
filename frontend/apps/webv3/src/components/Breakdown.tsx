import { useState } from 'react'
import { flushSync } from 'react-dom'
import { Button, cn, SectionHeading } from 'paper-ui'
import { ChevronDownIcon } from 'paper-ui/icons'
import { countLabel, pointsUnit, scoreFormat } from '../lib/format'
import type { Read } from '../lib/result'
type Row = { label: string; score: number; fill?: string }
type TagRow = { label: string; score: number; logs: number }

const shownTags = 6

/**
 * A score split such as Score by language: one row per item, highest first, with its points, its share of the total and
 * a bar. `fill` colours the row's bar, for example by activity; it defaults to a neutral.
 */
export function Breakdown<T>({ id, title, section, items, empty }: {
  id: string
  title: string
  section: Read<T>
  items: (data: T) => Row[]
  empty: string
}) {
  const rows = section.ok ? items(section.data).sort((left, right) => right.score - left.score) : []
  const total = rows.reduce((sum, row) => sum + row.score, 0)
  const share = (score: number) => (total ? score / total * 100 : 0)

  return (
    <BreakdownSection id={id} title={title} failed={!section.ok} empty={rows.length ? undefined : empty}>
      <ol className="m-0 list-none p-0 [&>li+li]:mt-5">
        {rows.map(row => (
          <BreakdownRow key={row.label} label={row.label} detail={`${pointsUnit(row.score)} · ${Math.round(share(row.score))}%`} score={row.score} width={share(row.score)} fill={row.fill} />
        ))}
      </ol>
    </BreakdownSection>
  )
}

/**
 * Score by tag: one row per tag, highest first, with its points and logs. The top six show until the reader asks for the
 * rest, which join the same list. A log counts toward each of its tags, so tags overlap: rows show no share, and bars are
 * measured against the largest tag's score.
 */
export function TagBreakdown<T>({ id, title, section, items, empty }: {
  id: string
  title: string
  section: Read<T>
  items: (data: T) => TagRow[]
  empty: string
}) {
  const [expanded, setExpanded] = useState(false)
  const rows = section.ok ? items(section.data).sort((left, right) => right.score - left.score) : []
  const top = rows[0]?.score ?? 0

  return (
    <BreakdownSection id={id} title={title} failed={!section.ok} empty={rows.length ? undefined : empty}>
      <div>
        <ol id={`${id}-list`} className="m-0 list-none p-0 [&>li+li]:mt-5">
          {(expanded ? rows : rows.slice(0, shownTags)).map(row => (
            <BreakdownRow key={row.label} label={row.label} detail={`${pointsUnit(row.score)} · ${countLabel(row.logs, 'log')}`} score={row.score} width={top ? row.score / top * 100 : 0} />
          ))}
        </ol>
        {rows.length > shownTags ? (
          <div className={cn('pt-5', expanded && 'sticky bottom-0 -mb-3 bg-canvas pb-3')}>
            <Button
              variant="outline"
              className="max-sm:w-full"
              aria-expanded={expanded}
              aria-controls={`${id}-list`}
              onClick={event => {
                if (!expanded) return setExpanded(true)
                flushSync(() => setExpanded(false))
                event.currentTarget.closest('section')?.scrollIntoView({ block: 'nearest' })
              }}
              trailingIcon={<ChevronDownIcon className={cn('transition-transform duration-quick ease-out motion-reduce:transition-none', expanded && 'rotate-flip')} />}
            >
              {expanded ? 'Show fewer' : `Show all ${rows.length} tags`}
            </Button>
          </div>
        ) : null}
      </div>
    </BreakdownSection>
  )
}

function BreakdownSection({ id, title, failed, empty, children }: {
  id: string
  title: string
  failed: boolean
  empty: string | undefined
  children: React.ReactNode
}) {
  return (
    <section aria-labelledby={id}>
      <SectionHeading level={2} id={id} title={title} />
      {failed ? <p className="mb-0 mt-2 text-metadata leading-160 text-muted">Could not retrieve this breakdown.</p> : empty ? <p className="mb-0 mt-2 text-metadata leading-160 text-muted">{empty}</p> : children}
    </section>
  )
}

function BreakdownRow({ label, detail, score, width, fill }: { label: string; detail: string; score: number; width: number; fill?: string }) {
  return (
    <li>
      <div className="mb-2 flex justify-between gap-4 text-ui wrap-anywhere">
        <span>{label}</span>
        <strong className="whitespace-nowrap tabular-nums">
          {scoreFormat.format(score)} <small className="font-regular text-muted">{detail}</small>
        </strong>
      </div>
      <span className="block h-2 bg-rule-subtle" aria-hidden="true">
        <span className={cn("block h-full min-w-0.5", fill ?? 'bg-muted')} style={{ width: `${width}%` }} />
      </span>
    </li>
  )
}
