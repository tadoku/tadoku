import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { adminKeys, adminOnly } from './admin-access'
import type { Content } from './result'
import { perViewer, viewerQueryOptions } from './session'
import { z } from './zod'

export const moderationPageSize = 20
const page = z.number().int().positive()

const getContests = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ official: z.boolean(), page }))
  .handler(async ({ data }) => {
    const { readContests } = await import('./admin-moderation.server')
    return readContests(data)
  })

const getParticipants = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ contestId: z.guid(), query: z.string().max(255), page }))
  .handler(async ({ data }) => {
    const { readParticipants } = await import('./admin-moderation.server')
    return readParticipants(data)
  })

const getLogs = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ contestId: z.guid(), userId: z.guid(), page }))
  .handler(async ({ data }) => {
    const { readLogs } = await import('./admin-moderation.server')
    return readLogs(data)
  })

const getOriginalLog = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ contestId: z.guid(), userId: z.guid(), logId: z.guid() }))
  .handler(async ({ data }) => {
    const { readOriginalLog } = await import('./admin-moderation.server')
    return readOriginalLog(data)
  })

const getAudit = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ contestId: z.guid(), userId: z.guid().optional(), page }))
  .handler(async ({ data }) => {
    const { readAudit } = await import('./admin-moderation.server')
    return readAudit(data)
  })

// Each tenant has its own origin and QueryClient. Drop private pages as soon as their view closes.
const moderation = { ...perViewer, retry: false, gcTime: 0 }
const key = [...adminKeys.all, 'moderation']

/** The sidebar and the workspace share the first official page as their access check. */
export const moderationContests = (official = true, page = 1) => queryOptions({
  ...moderation,
  // A background refresh could restore private titles after a newer denial. Refresh on entry only.
  staleTime: Infinity,
  queryKey: [...key, 'contests', official, page],
  queryFn: ({ client }) => checked(client, getContests({ data: { official, page } })),
})

// adminOnly returns a raw 403. The API hides flag denials behind a 404. Either closes the whole workspace.
async function checked<T>(client: QueryClient, request: Promise<Content<T>>): Promise<Content<T>> {
  const answer: Content<T> | Response = await request
  if (answer instanceof Response && answer.status === 403) void client.invalidateQueries({ queryKey: viewerQueryOptions().queryKey })
  const result: Content<T> = answer instanceof Response
    ? { kind: [403, 404].includes(answer.status) ? 'not-found' : 'unavailable' }
    : answer
  if (result.kind === 'not-found') client.setQueriesData({ queryKey: key }, result)
  return result
}

export const moderationParticipants = (contestId: string, query: string, page: number) => queryOptions({
  ...moderation,
  queryKey: [...key, 'participants', contestId, query, page],
  queryFn: ({ client }) => checked(client, getParticipants({ data: { contestId, query, page } })),
})

export const moderationLogs = (contestId: string, userId: string, page: number) => queryOptions({
  ...moderation,
  queryKey: [...key, 'logs', contestId, userId, page],
  queryFn: ({ client }) => checked(client, getLogs({ data: { contestId, userId, page } })),
})

export const moderationOriginal = (contestId: string, userId: string, logId: string) => queryOptions({
  ...moderation,
  queryKey: [...key, 'original', contestId, userId, logId],
  queryFn: ({ client, signal }) => checked(client, getOriginalLog({ data: { contestId, userId, logId }, signal })),
})

export const moderationAudit = (contestId: string, page: number, userId?: string) => queryOptions({
  ...moderation,
  queryKey: [...key, 'audit', contestId, userId, page],
  queryFn: ({ client }) => checked(client, getAudit({ data: { contestId, userId, page } })),
})
