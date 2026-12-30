import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { adminKeys, adminOnly } from './admin-access'
import type { Content } from './result'
import { perViewer } from './session'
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

// Each tenant has its own origin and QueryClient. Drop private pages as soon as their view closes.
const moderation = { ...perViewer, retry: false, gcTime: 0 }
const key = [...adminKeys.all, 'moderation']

/** The sidebar and the workspace share the first official page as their access check. */
export const moderationContests = (official = true, page = 1) => queryOptions({
  ...moderation,
  queryKey: [...key, 'contests', official, page],
  queryFn: () => getContests({ data: { official, page } }),
})

// A missing participant or contest can also mean the flag was switched off. Recheck the sidebar in either case.
async function checked<T>(client: QueryClient, request: Promise<Content<T>>) {
  const result = await request
  if (result.kind === 'not-found') await client.invalidateQueries({ queryKey: moderationContests().queryKey })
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
