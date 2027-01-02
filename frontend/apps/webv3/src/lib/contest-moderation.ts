import { CancelledError, keepPreviousData, queryOptions, skipToken, useQuery, useQueryClient, type QueryClient, type QueryFunctionContext, type QueryKey } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { contestActivityKeys } from './contest-activity'
import { homeKeys } from './home'
import { leaderboardKeys } from './leaderboard'
import { logUpdateSchema } from './log-draft'
import { logKeys, type ImmersionLog } from './logs'
import { userContestsKey, userLogsKey } from './management-keys'
import { settleMutation } from './mutation'
import { pageUnavailable } from './page-status'
import { contestLanguagesQuery, registrationChanges } from './registration'
import type { Content } from './result'
import { perViewer, viewerQueryOptions } from './session'
import { z } from './zod'

export const moderationPageSize = 20
const page = z.number().int().positive()

const getParticipants = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ contestId: z.guid(), query: z.string().max(255), page, userId: z.guid().optional() }))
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

// A late refresh must not reopen the workspace. Let the denying request finish for any loader awaiting it.
function closeWorkspace(client: QueryClient, denied?: QueryKey) {
  void client.cancelQueries({ queryKey: key, predicate: query => query.queryKey !== denied })
  client.setQueriesData({ queryKey: key }, { kind: 'not-found' })
  void client.invalidateQueries({ queryKey: viewerQueryOptions().queryKey })
}

async function checked<T>({ client, queryKey }: QueryFunctionContext, request: Promise<Content<T>>): Promise<Content<T>> {
  const result = await request
  if (result.kind === 'not-found') closeWorkspace(client, queryKey)
  return result
}

export function useLanguageNames() {
  const languages = useQuery(contestLanguagesQuery()).data
  const name = (code: string) => languages?.ok ? languages.data.find(item => item.code === code)?.name ?? code : code
  return { languages: languages?.ok ? languages.data : undefined, languageNames: (codes: string[]) => codes.map(name).join(', ') }
}

// Include the page and filter in each result so links still target the visible rows during a refresh.
export const moderationParticipants = (contestId: string, query: string, page: number) => queryOptions({
  ...moderation,
  queryKey: [...key, 'participants', contestId, query, page],
  queryFn: async context => ({
    ...await checked(context, getParticipants({ data: { contestId, query, page } })),
    query, page,
  }),
})

export const moderationParticipant = (contestId: string, userId: string) => queryOptions({
  ...moderation,
  queryKey: [...key, 'participants', contestId, 'user', userId],
  queryFn: context => checked(context, getParticipants({ data: { contestId, query: '', page: 1, userId } })),
})

export async function checkModerationAccess(client: QueryClient, contestId: string, cause: 'preload' | 'enter' | 'stay') {
  const session = viewerQueryOptions()
  const first = moderationParticipants(contestId, '', 1)
  const staleTime = cause === 'preload' ? Infinity : 0
  // A focus refresh can still be answering for the previous account. A stale time of zero would join it.
  if (cause !== 'preload') {
    await Promise.all([session, first].map(({ queryKey }) => client.cancelQueries({ queryKey, exact: true })))
  }
  const readAccess = () => client.fetchQuery({ ...first, staleTime }).catch(error => {
    // A sibling read can close the workspace and cancel this read before it answers.
    const current = client.getQueryData(first.queryKey)
    if (error instanceof CancelledError && current?.kind === 'not-found') return current
    throw error
  })
  // Within the workspace both reads can start together. Wait for both before exposing a selected log.
  const recheck = cause === 'stay'
    ? readAccess().then(
      value => ({ ok: true as const, value }),
      (reason: unknown) => ({ ok: false as const, reason }),
    )
    : undefined
  const viewer = await client.fetchQuery({ ...session, staleTime })
  if (viewer.status !== 'signed-in') {
    if (cause === 'stay') void client.cancelQueries({ queryKey: first.queryKey, exact: true })
    if (viewer.status === 'unavailable') pageUnavailable(client, session)
    return viewer.status
  }
  const settled = recheck ? await recheck : undefined
  if (settled && !settled.ok) throw settled.reason
  const access = settled ? settled.value : await readAccess()
  if (access.kind === 'unavailable') pageUnavailable(client, first)
  return access.kind
}

export const moderationLogs = (contestId: string, userId: string, page: number) => queryOptions({
  ...moderation,
  placeholderData: keepPreviousData,
  queryKey: [...key, 'logs', contestId, userId, page],
  queryFn: async context => ({
    ...await checked(context, getLogs({ data: { contestId, userId, page } })),
    page,
  }),
})

export const moderationAudit = (contestId: string, page: number, userId?: string) => queryOptions({
  ...moderation,
  placeholderData: keepPreviousData,
  queryKey: [...key, 'audit', contestId, userId, page],
  queryFn: async context => ({
    ...await checked(context, getAudit({ data: { contestId, userId, page } })),
    page,
  }),
})

export const registrationImpact = (data: RegistrationChange) => queryOptions({
  ...moderation,
  // Keep the revision the admin reviewed until they change the selection or the API rejects it.
  staleTime: Infinity,
  queryKey: [...key, 'registration', data],
  queryFn: context => checked(context, previewRegistration({ data, signal: context.signal })),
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
      closeWorkspace(client)
    }
    return result
  }
}

const correction = logUpdateSchema.pick({ logId: true, measure: true, tags: true })
  .extend({ contestId: z.guid(), userId: z.guid() })
export type Correction = z.infer<typeof correction>
const save = correction.extend({
  viewerId: z.guid(), page, original: z.string(), revision: z.string().length(64),
  description: logUpdateSchema.shape.description,
})
export type CorrectionSave = z.infer<typeof save>

const previewCorrection = createServerFn({ method: 'GET' })
  .inputValidator(correction)
  .handler(async ({ data }) => {
    const { readCorrectionScore } = await import('./contest-moderation.server')
    return readCorrectionScore(data)
  })

const saveCorrection = createServerFn({ method: 'POST' })
  .inputValidator(save)
  .handler(async ({ data }) => {
    const { writeCorrection } = await import('./contest-moderation.server')
    return writeCorrection(data)
  })

export const correctionScore = (data: Correction | undefined) => queryOptions({
  ...moderation,
  staleTime: Infinity,
  queryKey: [...key, 'correction', data],
  queryFn: data ? context => checked(context, previewCorrection({ data, signal: context.signal })) : skipToken,
})

// A moderator may have opened this draft before the latest preview was calculated.
export function entrySnapshot(log: ImmersionLog) {
  return JSON.stringify([log.amount, log.unit_name, log.duration_seconds, log.description, log.tags, log.score])
}

export function useCorrectLog() {
  const client = useQueryClient()
  return async (data: CorrectionSave) => {
    const { contestId, userId, logId } = data
    const result = await settleMutation(client, saveCorrection({ data }), {
      refetch: [
        [...key, 'participants', contestId], [...key, 'logs', contestId, userId], [...key, 'audit', contestId],
        contestActivityKeys.contestLogs(contestId), contestActivityKeys.contestProfiles(contestId),
        leaderboardKeys.standings, leaderboardKeys.contestEntries(contestId), homeKeys.board(contestId),
        logKeys.log(logId), userLogsKey(userId),
      ],
    })
    if (!result.ok && result.reason === 'forbidden') closeWorkspace(client)
    return result
  }
}
