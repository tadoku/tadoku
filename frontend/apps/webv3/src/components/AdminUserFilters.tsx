import { getRouteApi, stripSearchParams, useRouterState } from '@tanstack/react-router'
import { Tabbar, cn } from 'paper-ui'
import { z } from '../lib/zod'
import { stringifySearch } from '../lib/search'
import { renderExactLink } from './router-link'

const route = getRouteApi('/admin/users')

type ListSearch = ReturnType<typeof route.useSearch>

/**
 * A user tab's `?filter=` and `?tabPage=`, as route options to spread into the tab's route. The first filter is the
 * default; an unknown or missing filter or page falls back to the default, and the address leaves defaults out.
 */
export function userTabSearch<const F extends readonly [string, ...string[]]>(filters: F) {
  return {
    validateSearch: z.object({
      filter: z.enum(filters).default(filters[0]).catch(filters[0]),
      tabPage: z.coerce.number().int().min(1).default(1).catch(1),
    }),
    search: {
      middlewares: [stripSearchParams<{ filter: F[number]; tabPage: number } & ListSearch>({ filter: filters[0], tabPage: 1 })],
    },
  }
}

/**
 * A user tab's filters as pills under the tab bar, each labelled with its count, such as Participating · 3. Each link
 * keeps the list's search and page, and drops the tab's page so a new filter opens at its first page.
 */
export function UserTabFilters<F extends string>({ label, filters, current }: {
  /** Names the filters, such as "Contest filters". */
  label: string
  /** In order; the first is the default, which its link leaves out of the address. */
  filters: readonly { id: F; label: string; count: number }[]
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
          'min-h-chip-target rounded-pill border border-rule px-3 text-sm font-regular max-sm:px-3',
          'aria-[current=page]:border-ink aria-[current=page]:bg-ink aria-[current=page]:text-paper aria-[current=page]:shadow-none',
        ),
      }}
      links={filters.map(filter => ({
        id: filter.id,
        label: `${filter.label} · ${filter.count}`,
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
