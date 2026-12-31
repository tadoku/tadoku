import { queryOptions, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { userContestsKey, userLogsKey } from './management-keys'
import { settleMutation } from './mutation'
import { registrationChanges } from './registration'
import type { Content } from './result'
import { perViewer, viewerQueryOptions } from './session'
import { z } from './zod'

export const moderationPageSize = 20
const page = z.number().int().positive()

const getParticipants = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ contestId: z.guid(), query: z.string().max(255), page }))
  .handler(async ({ data }) => {
    const { readParticipants } = await import('./contest-moderation.server')
    return readParticipants(data)
  })

const getLogs = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ contestId: z.guid(), userId: z.guid(), page }))
  .handler(async ({ data }) => {
    const { readLogs } = await import('./contest-moderation.server')
    return readLogs(data)
  })

const getOriginalLog = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ contestId: z.guid(), userId: z.guid(), logId: z.guid() }))
  .handler(async ({ data }) => {
    const { readOriginalLog } = await import('./contest-moderation.server')
    return readOriginalLog(data)
  })

const getAudit = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ contestId: z.guid(), userId: z.guid().optional(), page }))
  .handler(async ({ data }) => {
    const { readAudit } = await import('./contest-moderation.server')
    return readAudit(data)
  })

const registration = z.object({ contestId: z.guid(), userId: z.guid(), languageCodes: z.array(z.string()) })
export type RegistrationChange = z.infer<typeof registration>

const previewRegistration = createServerFn({ method: 'GET' })
  .inputValidator(registration)
  .handler(async ({ data }) => {
    const { readRegistrationImpact } = await import('./contest-moderation.server')
    return readRegistrationImpact(data)
  })

const saveRegistration = createServerFn({ method: 'POST' })
  .inputValidator(registration.extend({ revision: z.string().min(1) }))
  .handler(async ({ data }) => {
    const { writeRegistration } = await import('./contest-moderation.server')
    return writeRegistration(data)
  })

// Each tenant has its own origin and QueryClient. Drop private pages as soon as their view closes.
const moderation = { ...perViewer, retry: false, gcTime: 0 }
const key = ['moderation']

// A session change can first surface on any moderation request. Close every pane on denial.
async function checked<T>(client: QueryClient, request: Promise<Content<T>>): Promise<Content<T>> {
  const result = await request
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

export const registrationImpact = (data: RegistrationChange) => queryOptions({
  ...moderation,
  // Keep the revision the admin reviewed until they change the selection or the API rejects it.
  staleTime: Infinity,
  queryKey: [...key, 'registration', data],
  queryFn: ({ client, signal }) => checked(client, previewRegistration({ data, signal })),
})

export function useUpdateRegistration() {
  const client = useQueryClient()
  return async (data: RegistrationChange & { revision: string }) => {
    const changes = registrationChanges(data.contestId, data.userId)
    const participants = [...key, 'participants', data.contestId]
    const result = await settleMutation(client, saveRegistration({ data }), {
      ...changes,
      refetch: [
        ...changes.refetch, userContestsKey, userLogsKey(data.userId),
        participants, [...key, 'logs', data.contestId], [...key, 'audit', data.contestId],
      ],
    })
    if (!result.ok && result.reason === 'conflict') {
      await client.invalidateQueries({ queryKey: participants })
    } else if (!result.ok && result.reason === 'forbidden') {
      client.setQueriesData({ queryKey: key }, { kind: 'not-found' })
      void client.invalidateQueries({ queryKey: viewerQueryOptions().queryKey })
    }
    return result
  }
}
