import { queryOptions, type QueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type {
  ImmersionProfileSummary,
  ImmersionLogs,
  ImmersionUserActivity,
  ImmersionUserProfile,
} from 'api-client'
import { logFiltersSchema } from './contest-filters'
import type { Read } from './result'
import { perViewer, viewerQueryOptions } from './session'
import { z } from './zod'

export const contestPageSize = 50
/** Profile and contest log lists both show 25 logs per page. */
export const activityPageSize = 25
export const recentLogCount = 5

export type ContestHistory = {
  contests: { id: string; title: string; private: boolean; contest_start: string; contest_end: string; languages: string[] }[]
  total: number
}

export type ProfileStatistics =
  | {
    status: 'found'
    /** The server's UTC date, so the year range and calendar don't depend on the browser's clock. */
    today: string
    profile: ImmersionUserProfile
    /** Parts that load independently, so each part reports its failure on its own. */
    activity: Read<ImmersionUserActivity> | null
    contests: Read<ContestHistory> | null
  }
  | { status: 'not-found' }
  | { status: 'unavailable' }

/** A profile year's address as the server function accepts it; a route answers 404 for anything else. */
export const profileStatisticsInput = z.object({
  userId: z.guid(),
  year: z.union([z.literal('all'), z.number().int().min(1000).max(9999)]),
  page: z.number().int().min(1),
})

const getProfileStatistics = createServerFn({ method: 'GET' })
  .inputValidator(profileStatisticsInput)
  .handler(async ({ data }) => {
    const { readProfileStatistics } = await import('./profile.server')
    return readProfileStatistics(data.userId, data.year, data.page)
  })

/** Key prefixes of one account's profile reads, for the changes to its logs and registrations. */
export const profileKeys = {
  statistics: (userId: string) => ['profile-statistics', userId.toLowerCase()],
  activity: (userId: string) => ['profile-activity', userId],
  recentLogs: (userId: string) => ['recent-logs', userId],
}

/** A profile's year as one viewer sees it: its contest history includes private contests for their participant. */
export const profileStatisticsQuery = (input: z.infer<typeof profileStatisticsInput>) => queryOptions({
  ...perViewer,
  queryKey: [...profileKeys.statistics(input.userId), input.year, input.page],
  queryFn: () => getProfileStatistics({ data: input }),
  retry: false,
  staleTime: 30_000,
})

/** A page of a profile's logs, newest first; its list fails on its own while the profile header still shows. */
export type ProfileActivity =
  | { status: 'found'; profile: ImmersionUserProfile; logs: Read<ImmersionLogs> }
  | { status: 'not-found' }
  | { status: 'unavailable' }

const activityInput = z.object({
  userId: z.guid(),
  page: z.number().int().min(1),
  /** Only one UTC calendar day's logs, as the statistics calendar links them. */
  date: z.iso.date().optional(),
})

const getProfileActivity = createServerFn({ method: 'GET' })
  .inputValidator(activityInput)
  .handler(async ({ data }) => {
    const { readProfileActivity } = await import('./profile.server')
    return readProfileActivity(data.userId, data.page, data.date)
  })

const getRecentLogs = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data }) => {
    const { readRecentLogs } = await import('./profile.server')
    return readRecentLogs(data)
  })

/** The learner's newest logs, as the home page's recent activity shows them. */
export const recentLogsQuery = (userId: string) => queryOptions({
  queryKey: profileKeys.recentLogs(userId),
  queryFn: () => getRecentLogs({ data: userId }),
  retry: false,
  staleTime: 30_000,
})

/**
 * Reads the viewer and, on their own profile, their account's log total, so the server already knows whether there is
 * anything to export. A failed read of the total fails no page.
 */
export async function prefetchOwnLogs(queryClient: QueryClient, profileId: string) {
  const viewer = await queryClient.ensureQueryData(viewerQueryOptions())
  if (viewer.status === 'signed-in' && viewer.userId === profileId.toLowerCase()) await queryClient.prefetchQuery(recentLogsQuery(viewer.userId))
}

export const profileActivityQuery = (input: z.infer<typeof activityInput>) => queryOptions({
  queryKey: [...profileKeys.activity(input.userId), input.page, input.date],
  queryFn: () => getProfileActivity({ data: input }),
  retry: false,
  staleTime: 30_000,
})

const summaryInput = profileStatisticsInput.omit({ page: true }).extend({ filters: logFiltersSchema })

const getProfileSummary = createServerFn({ method: 'GET' })
  .inputValidator(summaryInput)
  .handler(async ({ data }) => {
    const { readProfileSummary } = await import('./profile.server')
    return readProfileSummary(data.userId, data.year, data.filters)
  })

export const profileSummaryQuery = (input: z.infer<typeof summaryInput>) => queryOptions({
  queryKey: [...profileKeys.statistics(input.userId), input.year, 'summary', input.filters],
  queryFn: (): Promise<Read<ImmersionProfileSummary>> => getProfileSummary({ data: input }),
  staleTime: 30_000,
  retry: false,
})
