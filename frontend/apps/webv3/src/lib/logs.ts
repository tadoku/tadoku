import { keepPreviousData, queryOptions, skipToken, useQueryClient, type QueryClient, type QueryKey } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type {
  ImmersionContestRegistration,
  ImmersionContestView,
  ImmersionLog,
  ImmersionLogConfigurationOptions,
  ImmersionTagSuggestion,
} from 'api-client'
import { contestActivityKeys } from './contest-activity'
import { homeKeys } from './home'
import { leaderboardKeys } from './leaderboard'
import {
  logContestsUpdateSchema,
  logUpdateSchema,
  newLogSchema,
  scorePreviewSchema,
  type LastLogged,
  type LogContestsUpdate,
  type LogDraft,
  type LogUpdate,
  type NewLog,
  type ScorePreviewInput,
} from './log-draft'
import { settleMutation, type Changed } from './mutation'
import { profileKeys } from './profile'
import type { Result } from './result'
import { perViewer } from './session'
import { z } from './zod'

export type { ImmersionLog }

/** A registration the form can offer: the contract leaves its ID and contest optional because request bodies share it. */
export type Registration = ImmersionContestRegistration & { id: string; contest: ImmersionContestView }

/**
 * What the activity form offers one account: languages, activities and units, and its ongoing registrations.
 * `lastLogged` is what this browser remembered when the server read them, for the page it renders.
 */
export type LogOptions = {
  configuration: ImmersionLogConfigurationOptions
  registrations: Registration[]
  lastLogged?: LastLogged
}

export type LogFailure =
  | 'signed-out'
  | 'switched'
  | 'account-unavailable'
  | 'invalid'
  | 'forbidden'
  | 'not-found'
  | 'deleting'
  | 'unavailable'

/** Why saving a new log failed. `already-saved`: the draft's first save made a log, and the draft changed since. */
export type SaveLogFailure = LogFailure | 'already-saved'

// Named for the account it takes, so a tab from a build before accountId gets the outdated-build reload, not a validation error.
const getAccountLogOptions = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data }) => {
    const { readLogOptions } = await import('./logs.server')
    return readLogOptions(data)
  })

const ownerRegistrationsSchema = z.object({ viewerId: z.guid(), ownerId: z.guid() })
export type OwnerRegistrations = z.infer<typeof ownerRegistrationsSchema>

const getOwnerRegistrations = createServerFn({ method: 'GET' })
  .inputValidator(ownerRegistrationsSchema)
  .handler(async ({ data }) => {
    const { readOwnerRegistrations } = await import('./logs.server')
    return readOwnerRegistrations(data)
  })

const getLog = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data }) => {
    const { readLog } = await import('./logs.server')
    return readLog(data)
  })

// Named for the key it takes, so a save between a tab and a server of builds on either side of the key gets the
// outdated-build reload: a build without the key would save the log unkeyed, and saving it again would duplicate it.
const createKeyedLog = createServerFn({ method: 'POST' })
  .inputValidator(newLogSchema)
  .handler(async ({ data }) => {
    const { saveLog } = await import('./logs.server')
    return saveLog(data)
  })

const changeLog = createServerFn({ method: 'POST' })
  .inputValidator(logUpdateSchema)
  .handler(async ({ data }) => {
    const { updateLog } = await import('./logs.server')
    return updateLog(data)
  })

const changeLogContests = createServerFn({ method: 'POST' })
  .inputValidator(logContestsUpdateSchema)
  .handler(async ({ data }) => {
    const { updateLogContests } = await import('./logs.server')
    return updateLogContests(data)
  })

const removeLog = createServerFn({ method: 'POST' })
  .inputValidator(z.object({ viewerId: z.guid(), logId: z.guid() }))
  .handler(async ({ data }) => {
    const { deleteLog } = await import('./logs.server')
    return deleteLog(data)
  })

// A GET, because an estimate changes nothing.
const getScorePreview = createServerFn({ method: 'GET' })
  .inputValidator(scorePreviewSchema)
  .handler(async ({ data }) => {
    const { readScorePreview } = await import('./logs.server')
    return readScorePreview(data)
  })

const tagSuggestionsSchema = z.object({ accountId: z.guid(), query: z.string().max(255) })
export type TagSuggestionsRequest = z.infer<typeof tagSuggestionsSchema>

// Named for the account it takes, so a tab from a build before accountId gets the outdated-build reload, not a validation error.
const getAccountTagSuggestions = createServerFn({ method: 'GET' })
  .inputValidator(tagSuggestionsSchema)
  .handler(async ({ data }) => {
    const { readTagSuggestions } = await import('./logs.server')
    return readTagSuggestions(data)
  })

/** A description the account used before, with the language and activity of that log. */
export type RecentDescription = Pick<LogDraft, 'languageCode' | 'activityId' | 'description'>

const getRecentDescriptions = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data }) => {
    const { readRecentDescriptions } = await import('./logs.server')
    return readRecentDescriptions(data)
  })

/** Key prefixes of log reads, for the changes that alter logs or what the activity form offers. */
export const logKeys = {
  /** Every cached log. */
  logs: ['log'],
  log: (id: string) => [...logKeys.logs, id],
  tagSuggestions: (accountId: string) => ['tag-suggestions', accountId],
  recentDescriptions: (accountId: string) => ['recent-descriptions', accountId],
  options: (accountId: string) => ['log-options', accountId],
  ownerRegistrations: (accountId: string, ownerId: string) => ['owner-registrations', accountId, ownerId],
}

/**
 * The suggested tags of the draft's account containing `query`, with how often they used each. Another session suggests
 * nothing, as does a failed read; the previous suggestions stay visible while the next ones load.
 */
export const tagSuggestionsQuery = (accountId: string, query: string) => queryOptions({
  queryKey: [...logKeys.tagSuggestions(accountId), query],
  queryFn: async (): Promise<ImmersionTagSuggestion[]> => {
    const result = await getAccountTagSuggestions({ data: { accountId, query } })
    return result.ok ? result.data.suggestions : []
  },
  placeholderData: keepPreviousData,
  retry: false,
  staleTime: 60_000,
})

/** The draft's account's latest descriptions, newest first. Another session and a failed read suggest nothing. */
export const recentDescriptionsQuery = (accountId: string) => queryOptions({
  queryKey: logKeys.recentDescriptions(accountId),
  queryFn: async (): Promise<RecentDescription[]> => {
    const result = await getRecentDescriptions({ data: accountId })
    return result.ok ? result.data : []
  },
  retry: false,
  staleTime: 60_000,
})

/** The form's options for the account that started a draft; they don't change while that draft is open. */
export const logOptionsQuery = (accountId: string) => queryOptions({
  queryKey: logKeys.options(accountId),
  queryFn: () => getAccountLogOptions({ data: accountId }),
  retry: false,
  staleTime: Infinity,
})

/** The registrations the draft's account can submit a log of `ownerId` to: the owner's ongoing ones, whoever is viewing. */
export const ownerRegistrationsQuery = (accountId: string, ownerId: string) => queryOptions({
  queryKey: logKeys.ownerRegistrations(accountId, ownerId),
  queryFn: () => getOwnerRegistrations({ data: { viewerId: accountId, ownerId } }),
  retry: false,
  staleTime: Infinity,
})

/** A log as the viewer sees it: owners also see its contest submissions. */
export const logQuery = (id: string) => queryOptions({
  ...perViewer,
  queryKey: logKeys.log(id),
  queryFn: () => getLog({ data: id }),
  retry: false,
  staleTime: 30_000,
})

/**
 * A log as the draft's owner `ownerId` read it, for a page that edits it: it stays theirs after another account signs
 * in, so the draft is kept rather than replaced.
 */
export const draftLogQuery = (id: string, ownerId: string) => queryOptions({
  queryKey: [...logKeys.log(id), ownerId],
  queryFn: () => getLog({ data: id }),
  retry: false,
  staleTime: 30_000,
})

/** What a log's owner sees of their own record, whoever changed the log: an administrator's edit changes the owner's. */
const ownerReads = (ownerId: string): QueryKey[] => [
  profileKeys.statistics(ownerId),
  profileKeys.activity(ownerId),
  profileKeys.recentLogs(ownerId),
  logKeys.tagSuggestions(ownerId),
  logKeys.recentDescriptions(ownerId),
  logKeys.options(ownerId),
]

/**
 * What a log's contest scores feed, in every contest: a mutation doesn't know all the contests a log was or is
 * submitted to, and a log in an official contest also counts on the yearly and all-time standings.
 */
const contestReads = (): QueryKey[] => [
  leaderboardKeys.standings,
  contestActivityKeys.logs,
  contestActivityKeys.profiles,
  leaderboardKeys.entries,
  homeKeys.boards,
]

/**
 * Saves a log, which is personal until the contest step submits it. A saved log is cached for its contest step, its
 * detail page reads it again and the reads it changes are refreshed when next shown; a refusal because the session
 * ended or another account signed in refreshes the viewer. A failed request is reported as `unavailable`, because the
 * log may or may not have been saved; saving the same draft again returns the log its first save made.
 */
export function useSaveLog() {
  const queryClient = useQueryClient()
  return async (log: NewLog) => cacheDraft(queryClient, log.viewerId,
    await settleMutation(queryClient, createKeyedLog({ data: log }), logChanged(saved => ownerReads(saved.user_id))))
}

/** Updates a log like `useSaveLog` saves one. The API rescores its submissions to unfinished contests. */
export function useUpdateLog() {
  const queryClient = useQueryClient()
  return async (change: LogUpdate) => cacheDraft(queryClient, change.viewerId,
    await settleMutation(queryClient, changeLog({ data: change }), logChanged(log => [...ownerReads(log.user_id), ...contestReads()])))
}

/**
 * Changes a log's contest submissions like `useSaveLog` saves a log, leaving its owner's profile totals as they were.
 * Repeating the same change is safe.
 */
export function useUpdateLogContests() {
  const queryClient = useQueryClient()
  return async (change: LogContestsUpdate) => cacheDraft(queryClient, change.viewerId,
    await settleMutation(queryClient, changeLogContests({ data: change }), logChanged(contestReads)))
}

/** Deletes a log for the account that viewed it. A failed request is `unavailable`: the log may or may not be gone. */
export function useDeleteLog() {
  const queryClient = useQueryClient()

  // Every read is left to refetch when next shown: a log change ends on a page that shows none of them.
  return async (viewerId: string, log: Pick<ImmersionLog, 'id' | 'user_id'>): Promise<Result<null, LogFailure>> =>
    settleMutation(queryClient, removeLog({ data: { viewerId, logId: log.id } }), {
      stale: [logKeys.log(log.id), ...ownerReads(log.user_id), ...contestReads()],
    })
}

/** What a saved log changes: the reads `changedReads` names go stale and its detail page reads it again. */
const logChanged = (changedReads: (log: ImmersionLog) => QueryKey[]) => ({ data }: { data: ImmersionLog }): Changed => ({
  stale: changedReads(data),
  remove: [logQuery(data.id).queryKey],
})

/** Caches a saved log for its contest step, as the account that saved it reads it there. */
function cacheDraft<T extends Result<ImmersionLog, SaveLogFailure>>(queryClient: QueryClient, viewerId: string, result: T) {
  if (result.ok) queryClient.setQueryData(draftLogQuery(result.data.id, viewerId).queryKey, result)
  return result
}

/** The API's estimate for a complete draft. The previous estimate stays visible while the next one loads. */
export const scorePreviewQuery = (input: ScorePreviewInput | undefined) => queryOptions({
  queryKey: ['score-preview', input],
  queryFn: input ? () => getScorePreview({ data: input }) : skipToken,
  placeholderData: keepPreviousData,
  retry: false,
  staleTime: Infinity,
})
