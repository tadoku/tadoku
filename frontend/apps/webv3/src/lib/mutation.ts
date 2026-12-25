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
 * Why a server function call has no answer of its own. Webv3's server answers a call it refuses, such as an admin
 * change from a session that is no longer an administrator's, with a raw 403 response, and the call resolves to that
 * response instead of an answer: that is `forbidden`. A failed request, or any other raw response, is `unavailable`,
 * because the change may or may not have been made.
 */
export const unanswered = (cause: unknown) =>
  cause instanceof Response && cause.status === 403 ? 'forbidden' as const : 'unavailable' as const

const succeeded = <T extends Outcome>(result: T): result is Extract<T, { ok: true }> => result.ok

/**
 * Awaits a change and applies its outcome to the cache. A call without an answer of its own is `forbidden` or
 * `unavailable`, as `unanswered` tells them apart. A success invalidates what `changed` names; a refusal because the session ended or
 * another account signed in reads the viewer again. Every module's failure reasons must include `forbidden` and
 * `unavailable`.
 */
export async function settleMutation<T extends Outcome>(
  queryClient: QueryClient,
  request: Promise<T>,
  changed: Changed | ((result: Extract<T, { ok: true }>) => Changed) = {},
): Promise<T | { ok: false; reason: 'forbidden' | 'unavailable' }> {
  const result = await request.then(
    (answer: T | Response) => answer instanceof Response ? { ok: false, reason: unanswered(answer) } as const : answer,
    (failure: unknown) => ({ ok: false, reason: unanswered(failure) } as const),
  )

  if (result.ok) {
    const { remove = [], stale = [], refetch = [], refetchNow = [] } =
      typeof changed !== 'function' ? changed : succeeded(result) ? changed(result) : {}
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
