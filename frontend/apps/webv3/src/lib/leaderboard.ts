import { queryOptions } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type { ImmersionContestView, ImmersionLeaderboard, ImmersionLeaderboardEntry } from 'api-client'
import { z } from './zod'
import type { Identified } from './home'
import type { Read } from './result'
import { perViewer } from './session'

/** Whose scores a standings table ranks. Global boards count official contests only. */
export type StandingsScope =
  | { kind: 'contest'; contestId: string }
  | { kind: 'year'; year: number }
  | { kind: 'all-time' }

export const standingsPageSize = 50

/** The first year with official standings, where the year list starts. */
export const firstYear = 2020

export const leaderboardHref = {
  latest: (page = 1) => `/leaderboard/latest/${page}`,
  yearly: (year: number, page = 1) => `/leaderboard/yearly/${year}/${page}`,
  allTime: (page = 1) => `/leaderboard/all-time/${page}`,
}

/** A contest's board: the contest whose standings and conditions the page shows. */
export interface ContestBoard {
  contest: Identified<ImmersionContestView>
}

/** A contest's board, or `none` when the contest doesn't exist: no official contest yet, or an unknown ID. */
export type BoardRead = { kind: 'board'; board: ContestBoard } | { kind: 'none' } | { kind: 'unavailable' }

const standingsInput = z.object({
  scope: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('contest'), contestId: z.guid() }),
    z.object({ kind: z.literal('year'), year: z.int() }),
    z.object({ kind: z.literal('all-time') }),
  ]),
  page: z.int().min(1),
})

const getStandings = createServerFn({ method: 'GET' })
  .inputValidator(standingsInput)
  .handler(async ({ data }) => {
    const { readStandings } = await import('./leaderboard.server')
    return readStandings(data.scope, data.page)
  })

const getContestEntry = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ contestId: z.guid(), userId: z.guid() }))
  .handler(async ({ data }) => {
    const { readContestEntry } = await import('./leaderboard.server')
    return readContestEntry(data.contestId, data.userId)
  })

const getLatestBoard = createServerFn({ method: 'GET' }).handler(async () => {
  const { readLatestBoard } = await import('./leaderboard.server')
  return readLatestBoard()
})

const getContestBoard = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data }) => {
    const { readContestBoard } = await import('./leaderboard.server')
    return readContestBoard(data)
  })

/** Key prefixes of the standings and contest places, for the changes that move scores. */
export const leaderboardKeys = {
  /** Every page of every board. */
  standings: ['standings'],
  /** Every participant's place in every contest. */
  entries: ['contest-entry'],
  contestEntries: (contestId: string) => [...leaderboardKeys.entries, contestId],
}

/** One page of standings, counted from 1. */
export const standingsQuery = (scope: StandingsScope, page: number) => queryOptions({
  queryKey: [...leaderboardKeys.standings, scope, page],
  queryFn: (): Promise<Read<ImmersionLeaderboard>> => getStandings({ data: { scope, page } }),
  staleTime: 30_000,
  retry: false,
})

/** A participant's place on a contest's board at any rank, or null when they aren't on it. */
export const contestEntryQuery = (contestId: string, userId: string) => queryOptions({
  queryKey: [...leaderboardKeys.contestEntries(contestId), userId],
  queryFn: (): Promise<Read<ImmersionLeaderboardEntry | null>> => getContestEntry({ data: { contestId, userId } }),
  staleTime: 30_000,
  retry: false,
})

export const latestBoardQuery = () => queryOptions({
  queryKey: ['latest-board'],
  queryFn: (): Promise<BoardRead> => getLatestBoard(),
  staleTime: 30_000,
  retry: false,
})

/** A contest's board as the viewer sees it: administrators can also open deleted contests. */
export const contestBoardQuery = (contestId: string) => queryOptions({
  ...perViewer,
  queryKey: ['contest-board', contestId],
  queryFn: (): Promise<BoardRead> => getContestBoard({ data: contestId }),
  staleTime: 30_000,
  retry: false,
})

/** The leading integer of a page or year path segment, or `fallback`, so legacy page and year URLs keep working. A page path such as `2/extra` reads as 2. */
export function pathNumber(segment: string | undefined, fallback: number) {
  const value = Number.parseInt(segment ?? '', 10)
  return Number.isSafeInteger(value) ? value : fallback
}

export const pageNumber = (segment: string | undefined) => Math.max(1, pathNumber(segment, 1))

/** Where a contest's round and its registration stand on one UTC calendar day. Registration closes separately from the round. */
export interface ContestPhase {
  started: boolean
  ended: boolean
  ongoing: boolean
  /** Whether the contest accepts new participants. Registered participants can change languages until it ends. */
  registrationOpen: boolean
}

/** The phase on `today`, a `YYYY-MM-DD` UTC day: contest days run from the start's first to the end's last UTC second. */
export function contestPhase(contest: Pick<ImmersionContestView, 'contest_start' | 'contest_end' | 'registration_end'>, today: string): ContestPhase {
  const started = today >= contest.contest_start
  const ended = today > contest.contest_end
  return { started, ended, ongoing: started && !ended, registrationOpen: !ended && today <= contest.registration_end }
}

/** The UTC calendar day a query's answer was read, which decides a contest's phase on the server and after hydration. */
export const readDay = (dataUpdatedAt: number) => new Date(dataUpdatedAt).toISOString().slice(0, 10)
