import { getRouteApi, stripSearchParams } from '@tanstack/react-router'
import { z } from './zod'

const listRoute = getRouteApi('/admin/users')

type ListSearch = ReturnType<typeof listRoute.useSearch>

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
