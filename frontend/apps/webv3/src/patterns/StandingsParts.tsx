import { cn } from 'paper-ui'
import type { ReactNode } from 'react'
const podium = {
  1: 'bg-podium-1 text-on-podium-1',
  2: 'bg-podium-2 text-on-podium-2',
  3: 'bg-podium-3 text-on-podium-3',
} as const

/**
 * A participant's rank; the top three sit on gold, silver and bronze marks. A rank under filters never does: the podium
 * stays the mark of the overall result.
 */
export function Rank({ rank, tied, filtered = false }: { rank: number; tied: boolean; filtered?: boolean }) {
  const medal = !filtered && rank >= 1 && rank <= 3 ? podium[rank as 1 | 2 | 3] : null
  return (
    <span
      className={cn(
        "inline-flex h-7 min-w-7 items-center justify-center rounded-chip px-1 tabular-nums whitespace-nowrap [&_abbr]:no-underline",
        medal ? cn('font-bold', medal) : 'text-muted',
      )}
      data-podium={medal ? rank : undefined}
    >
      {tied ? <abbr title="Tied rank">T</abbr> : null}{rank}
    </span>
  )
}

/** A participant's name, with a filled You pill on the viewer's own row. */
export function Person({ children, you }: { children: ReactNode; you?: boolean }) {
  return (
    <span className="inline-flex flex-wrap items-baseline gap-x-2 gap-y-1 wrap-anywhere">
      {children}
      {you ? (
        <span className="relative -top-px inline-block rounded-chip bg-action px-2 py-px text-xs leading-150 font-bold tracking-wide text-on-action">
          You
        </span>
      ) : null}
    </span>
  )
}
