import { queryOptions, useQuery } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { z } from './zod'
import type { ImmersionContest, ImmersionContestSummary, ImmersionContestView, ImmersionLeaderboard } from 'api-client'
import { contestsQuery } from './contests'
import { latestBoardQuery } from './leaderboard'
import { profileKeys, profileStatisticsQuery, recentLogsQuery } from './profile'
import type { Read } from './result'
import { needsEarlierActivity } from './recent-activity'
import { perViewer, type Viewer } from './session'

/** A contest with its ID. Contest bodies share the schema, so the contract leaves `id` optional. */
export type Identified<T> = T & { id: string }

export interface HomeBoard {
  summary: ImmersionContestSummary | null
  standings: ImmersionLeaderboard | null
}

export interface HomeData extends HomeBoard {
  latestContest: Identified<ImmersionContestView> | null
}

/** The next official round: `ok: false` when it can't be read, `null` data when none is scheduled. */
export type NextContestRead = Read<Identified<ImmersionContest> | null>

const getHomeBoard = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data }) => {
    const { readHomeBoard } = await import('./home.server')
    return readHomeBoard(data)
  })

const getGettingGoingCleared = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data }) => {
    const { readGettingGoingCleared } = await import('./home.server')
    return readGettingGoingCleared(data)
  })

const getNextContest = createServerFn({ method: 'GET' }).handler(async () => {
  const { readNextContest } = await import('./home.server')
  return readNextContest()
})

/** Key prefixes of the home page's contest boards, for the changes that move scores. */
export const homeKeys = {
  boards: ['home-board'],
  board: (contestId: string) => [...homeKeys.boards, contestId],
}

/** The summary and top standings for the latest contest, read as soon as that contest is known. */
export const homeBoardQuery = (contestId: string) => queryOptions({
  queryKey: homeKeys.board(contestId),
  queryFn: () => getHomeBoard({ data: contestId }),
  staleTime: 30_000,
  retry: false,
  retryOnMount: false,
})

export const nextContestQuery = () => queryOptions({
  queryKey: ['next-contest'],
  queryFn: (): Promise<NextContestRead> => getNextContest(),
  staleTime: 30_000,
  retry: false,
  retryOnMount: false,
})

/** The latest contest with its board, as one view for the home page. */
export function useHomeData() {
  const latest = useQuery(latestBoardQuery())
  const contest = latest.data?.kind === 'board' ? latest.data.board.contest : null
  const board = useQuery({ ...homeBoardQuery(contest?.id ?? ''), enabled: contest !== null })

  let data: HomeData | undefined
  if (latest.data?.kind === 'none') data = { latestContest: null, summary: null, standings: null }
  else if (contest && board.data) data = { latestContest: contest, ...board.data }

  return {
    data,
    dataUpdatedAt: latest.dataUpdatedAt,
    isError: latest.isError || latest.data?.kind === 'unavailable' || board.isError,
    isFetching: latest.isFetching || board.isFetching,
    refetch: () => {
      void latest.refetch()
      if (contest) void board.refetch()
    },
  }
}

/**
 * The home page's reads for a signed-in learner: this year's statistics, their newest logs and the contests they joined,
 * in whichever year those run.
 */
export const memberDashboardQueries = (viewer: Extract<Viewer, { status: 'signed-in' }>, year: number) => [
  profileStatisticsQuery({ userId: viewer.userId, year, page: 1 }),
  recentLogsQuery(viewer.userId),
  contestsQuery({ kind: 'joined' }, 1),
] as const

/** Reuse the profile cache and stop at the first gap beyond the activity map. */
export const earlierActivityQuery = (userId: string, year: number) => queryOptions({
  ...perViewer,
  queryKey: [...profileKeys.statistics(userId), year, 'earlier-activity'],
  queryFn: async ({ client }) => {
    const read = (year: number) => client.fetchQuery(profileStatisticsQuery({ userId, year, page: 1 }))
    const current = await read(year)
    if (current.status !== 'found' || !current.activity?.ok) return []

    const scores = new Map(current.activity.data.scores.map(day => [day.date, day.score]))
    const history = []
    for (let first = year; needsEarlierActivity(scores, current.today, first); first--) {
      const earlier = await read(first - 1).catch(() => ({ status: 'unavailable' as const }))
      if (earlier.status !== 'found') break
      const days = earlier.activity?.ok ? earlier.activity.data.scores : []
      history.unshift({ days, contests: earlier.contests })
      if (!days.length) break
      for (const day of days) scores.set(day.date, day.score)
    }
    return history
  },
  staleTime: 30_000,
  retry: false,
})

/**
 * Whether the learner cleared Get started in any year since their account was created. Once they have, a cookie for
 * their account on this browser answers it without reading their history again, and the answer stays fresh; a no is
 * read again when the page next mounts after 30 seconds, so progress or a recovered read reaches it.
 */
export const gettingGoingClearedQuery = (accountId: string) => queryOptions({
  queryKey: ['getting-going-cleared', accountId],
  queryFn: () => getGettingGoingCleared({ data: accountId }),
  staleTime: ({ state }) => (state.data === true ? Infinity : 30_000),
  refetchOnWindowFocus: false,
  retry: false,
  retryOnMount: false,
})
