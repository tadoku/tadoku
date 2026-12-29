import { hashKey, queryOptions, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type { ImmersionContestProfileSummary, ImmersionContestRegistration, ImmersionContestView, ImmersionLogs, ImmersionScores } from 'api-client'
import { z } from './zod'
import { logFiltersSchema } from './contest-filters'
import { homeKeys } from './home'
import { leaderboardKeys } from './leaderboard'
import { logKeys, type LogFailure } from './logs'
import { settleMutation } from './mutation'
import type { Read, Result } from './result'

/** A participant's registration with the contest it belongs to, which the contract leaves optional. */
export type ContestEntry = ImmersionContestRegistration & { contest: ImmersionContestView & { id: string } }

/** One participant's standing in one contest. */
export type ContestProfile =
  | { status: 'found'; registration: ContestEntry; scores: ImmersionScores }
  | { status: 'not-found' }
  | { status: 'unavailable' }

const logsInput = z.object({
  contestId: z.guid(),
  /** Only this participant's logs. */
  userId: z.guid().optional(),
  page: z.int().min(1),
  filters: logFiltersSchema.optional(),
})

const profileInput = z.object({ contestId: z.guid(), userId: z.guid() })

const summaryInput = profileInput.extend({ filters: logFiltersSchema })

/** A participant's contest summary under some filters, with the UTC day it was read, where the activity chart ends. */
export type ContestSummary = ImmersionContestProfileSummary & { today: string }

/** A moderator's removal of a log from a contest, for the account that opened the page. */
export const detachSchema = z.object({
  viewerId: z.guid(),
  contestId: z.guid(),
  logId: z.guid(),
  reason: z.string().trim().min(1).max(1000),
})

export type Detach = z.infer<typeof detachSchema>

const getContestLogs = createServerFn({ method: 'GET' })
  .inputValidator(logsInput)
  .handler(async ({ data }) => {
    const { readContestLogs } = await import('./contest-activity.server')
    return readContestLogs(data)
  })

const getContestProfile = createServerFn({ method: 'GET' })
  .inputValidator(profileInput)
  .handler(async ({ data }) => {
    const { readContestProfile } = await import('./contest-activity.server')
    return readContestProfile(data.contestId, data.userId)
  })

const getContestSummary = createServerFn({ method: 'GET' })
  .inputValidator(summaryInput)
  .handler(async ({ data }) => {
    const { readContestSummary } = await import('./contest-activity.server')
    return readContestSummary(data)
  })

const postDetach = createServerFn({ method: 'POST' })
  .inputValidator(detachSchema)
  .handler(async ({ data }) => {
    const { detachLog } = await import('./contest-activity.server')
    return detachLog(data)
  })

/** Keep the current results while filters change, but never label them with another page number. */
const sameList = ({ contestId, userId, page }: { contestId: string; userId?: string; page?: number }) =>
  <T>(previous: T | undefined, query?: { queryKey: readonly unknown[] }) =>
    query?.queryKey[1] === contestId && query.queryKey[2] === userId && (page === undefined || query.queryKey[4] === page) ? previous : undefined

/** Key prefixes of contest logs and participant profiles, for the changes that move scores. */
export const contestActivityKeys = {
  /** Every contest's logs. */
  logs: ['contest-logs'],
  contestLogs: (contestId: string) => [...contestActivityKeys.logs, contestId],
  /** Every participant's profile and summaries in every contest. */
  profiles: ['contest-profile'],
  contestProfiles: (contestId: string) => [...contestActivityKeys.profiles, contestId],
  profile: (contestId: string, userId: string) => [...contestActivityKeys.contestProfiles(contestId), userId],
}

const logListKey = ({ contestId, userId, filters }: z.infer<typeof logsInput>) =>
  [...contestActivityKeys.contestLogs(contestId), userId, hashKey([filters])]

/** Filter changes can also change the page, but must update the menu immediately. */
export function isLogListActive(queryClient: QueryClient, input: z.infer<typeof logsInput>) {
  return queryClient.getQueryCache().find({ queryKey: logListKey(input), exact: false, type: 'active' }) !== undefined
}

/** A page of a contest's logs, newest first, counted from 1, optionally only those the filters match. */
export const contestLogsQuery = (input: z.infer<typeof logsInput>) => queryOptions({
  queryKey: [...logListKey(input), input.page],
  queryFn: (): Promise<Read<ImmersionLogs>> => getContestLogs({ data: input }),
  placeholderData: sameList(input),
  staleTime: 30_000,
  retry: false,
})

export const contestProfileQuery = (input: z.infer<typeof profileInput>) => queryOptions({
  queryKey: contestActivityKeys.profile(input.contestId, input.userId),
  queryFn: (): Promise<ContestProfile> => getContestProfile({ data: input }),
  staleTime: 30_000,
  retry: false,
})

/** A participant's score, days and breakdowns over the logs the filters match; each breakdown ignores its own filter. */
export const contestSummaryQuery = (input: z.infer<typeof summaryInput>) => queryOptions({
  queryKey: [...contestActivityKeys.profile(input.contestId, input.userId), 'summary', input.filters],
  queryFn: (): Promise<Read<ContestSummary>> => getContestSummary({ data: input }),
  placeholderData: sameList(input),
  staleTime: 30_000,
  retry: false,
})

/**
 * Removes a log from a contest. A removal refreshes what it changes: the contest's logs, summary, participant profiles
 * and places, the log's submissions and the standings, every board because leaving an official contest also takes the
 * log off the yearly and all-time ones. A failed request is `unavailable`: the log may or may not have been removed.
 */
export function useDetachLog() {
  const queryClient = useQueryClient()

  return async (detach: Detach): Promise<Result<null, LogFailure>> => {
    const { contestId, logId } = detach
    return settleMutation(queryClient, postDetach({ data: detach }), {
      refetch: [
        contestActivityKeys.contestLogs(contestId),
        leaderboardKeys.standings,
        contestActivityKeys.contestProfiles(contestId),
        leaderboardKeys.contestEntries(contestId),
        homeKeys.board(contestId),
        logKeys.log(logId),
      ],
    })
  }
}
