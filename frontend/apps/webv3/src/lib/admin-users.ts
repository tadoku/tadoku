import { queryOptions } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { adminOnly } from './admin-access'
import type { Read } from './leaderboard'

const getUserCount = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { readUserCount } = await import('./admin-users.server')
    return readUserCount()
  })

/** How many accounts Tadoku has. */
export const userCountQuery = () => queryOptions({
  queryKey: ['admin', 'user-count'],
  queryFn: (): Promise<Read<number>> => getUserCount(),
  staleTime: 30_000,
  retry: false,
})
