import { cn } from 'paper-ui'
import type { ReactNode } from 'react'
const podium = {
  1: 'bg-podium-1 text-on-podium-1',
  2: 'bg-podium-2 text-on-podium-2',
  3: 'bg-podium-3 text-on-podium-3',
} as const

/**
 * A participant's rank; the top three sit on gold, silver and bronze marks. A rank under filters is outlined and never
 * on a podium mark, which stays the mark of the overall result.
 */
export function Rank({ rank, filtered = false, children }: { rank: number; filtered?: boolean; children?: ReactNode }) {
  const medal = !filtered && rank >= 1 && rank <= 3 ? podium[rank as 1 | 2 | 3] : null
  return (
    <span
      className={cn(
        "inline-flex h-7 min-w-7 items-center justify-center rounded-chip px-1 tabular-nums whitespace-nowrap [&_abbr]:no-underline",
        filtered ? 'border border-field-edge px-1.5 text-ink' : medal ? cn('font-bold', medal) : 'text-muted',
      )}
      data-podium={medal ? rank : undefined}
      data-rank={filtered ? 'filtered' : undefined}
    >
      {children ?? rank}
    </span>
  )
}

/** A participant's name, with a filled You pill on the viewer's own row. */
export function Person({ children, you }: { children: ReactNode; you?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1">
      {children}
      {you ? (
        <span className="relative -top-px inline-block rounded-chip bg-action px-2 py-px text-xs leading-150 font-bold tracking-wide text-on-action">
          You
        </span>
      ) : null}
    </span>
  )
}
