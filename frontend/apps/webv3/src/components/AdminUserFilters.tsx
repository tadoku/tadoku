import { getRouteApi, useRouterState } from '@tanstack/react-router'
import { Tabbar, cn } from 'paper-ui'
import { stringifySearch } from '../lib/search'
import { renderExactLink } from './router-link'

const route = getRouteApi('/admin/users')

/**
 * A user tab's filters as pills under the tab bar, each labelled with its count, such as Participating · 3. Each link
 * keeps the list's search and page, and drops the tab's page so a new filter opens at its first page.
 */
export function UserTabFilters<F extends string>({ label, filters, current }: {
  /** Names the filters, such as "Contest filters". */
  label: string
  /** In order; the first is the default, which its link leaves out of the address. A count is left out until it's read. */
  filters: readonly { id: F; label: string; count?: number }[]
  current: F
}) {
  const { q, page } = route.useSearch()
  const pathname = useRouterState({ select: state => state.location.pathname })

  return (
    <Tabbar
      label={label}
      renderLink={renderExactLink}
      className="mb-4"
      classNames={{
        list: 'gap-2 shadow-none',
        link: cn(
          'min-h-chip-target max-sm:min-h-target rounded-pill border border-rule px-3 text-sm font-regular max-sm:px-3',
          'aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-paper aria-[current=page]:shadow-none',
        ),
      }}
      links={filters.map(filter => ({
        id: filter.id,
        label: filter.count === undefined ? filter.label : `${filter.label} · ${filter.count}`,
        href: `${pathname}${stringifySearch({
          ...(q ? { q } : {}),
          ...(page ? { page } : {}),
          ...(filter.id === filters[0]?.id ? {} : { filter: filter.id }),
        })}`,
        current: filter.id === current,
      }))}
    />
  )
}
