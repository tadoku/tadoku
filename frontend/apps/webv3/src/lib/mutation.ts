import type { QueryClient, QueryKey } from '@tanstack/react-query'
import { viewerQueryOptions } from './session'

type Outcome = { ok: true } | { ok: false; reason: string }

/** The reads a successful change made outdated, by the key prefixes their owners export. */
export interface Changed {
  /** Dropped from the cache, for reads of what the change deleted. */
  remove?: QueryKey[]
  /** Refetched when next shown, for reads the page the change ends on doesn't show. */
  stale?: QueryKey[]
  /** Refetched now when a mounted page shows them, otherwise when next shown. */
  refetch?: QueryKey[]
  /** Refetched now even when no page shows them, for what the page a change returns to shows at once. */
  refetchNow?: QueryKey[]
}

/**
 * Awaits a change and applies its outcome to the cache. A failed request is `unavailable`, because the change may or
 * may not have been made. A success invalidates what `changed` names; a refusal because the session ended or another
 * account signed in reads the viewer again. Every module's failure reasons must include `unavailable`.
 */
export async function settleMutation<T extends Outcome>(
  queryClient: QueryClient,
  request: Promise<T>,
  changed: Changed | ((result: Extract<T, { ok: true }>) => Changed) = {},
): Promise<T | { ok: false; reason: 'unavailable' }> {
  const result = await request.catch(() => ({ ok: false, reason: 'unavailable' }) as const)

  if (result.ok) {
    const { remove = [], stale = [], refetch = [], refetchNow = [] } =
      typeof changed === 'function' ? changed(result as Extract<T, { ok: true }>) : changed
    remove.forEach(queryKey => queryClient.removeQueries({ queryKey }))
    await Promise.all([
      ...stale.map(queryKey => queryClient.invalidateQueries({ queryKey, refetchType: 'none' })),
      ...refetch.map(queryKey => queryClient.invalidateQueries({ queryKey })),
      ...refetchNow.map(queryKey => queryClient.invalidateQueries({ queryKey, refetchType: 'all' })),
    ])
  } else if (result.reason === 'switched' || result.reason === 'signed-out') {
    await queryClient.invalidateQueries({ queryKey: viewerQueryOptions().queryKey })
  }
  return result
}
