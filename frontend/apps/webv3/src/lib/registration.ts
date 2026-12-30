import { queryOptions, useQuery, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type { ImmersionLanguage } from 'api-client'
import { contestActivityKeys } from './contest-activity'
import { contestKeys } from './contests'
import { homeKeys } from './home'
import { leaderboardKeys } from './leaderboard'
import { logKeys } from './logs'
import { settleMutation } from './mutation'
import { profileKeys } from './profile'
import type { Read } from './result'
import { perViewer, viewerQueryOptions } from './session'
import { z } from './zod'

/** The signed-in viewer's registration for one contest, or `unavailable` when it can't be read. */
export type RegistrationRead =
  | { kind: 'registered'; languages: ImmersionLanguage[] }
  | { kind: 'not-registered' }
  | { kind: 'unavailable' }

/** A registration save for the account that opened the form, with one to three distinct language codes. */
export const registrationSaveSchema = z.object({
  contestId: z.guid(),
  viewerId: z.guid(),
  languageCodes: z.array(z.string().min(1)).min(1).max(3).refine(codes => new Set(codes).size === codes.length),
})

export type RegistrationSave = z.infer<typeof registrationSaveSchema>

export type RegistrationFailure =
  | 'signed-out'
  | 'switched'
  | 'account-unavailable'
  | 'suspended'
  | 'closed'
  | 'forbidden'
  | 'invalid'
  | 'not-found'
  | 'deleting'
  | 'unavailable'

export type RegistrationResult = { ok: true } | { ok: false; reason: RegistrationFailure }

const getRegistration = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data }) => {
    const { readRegistration } = await import('./registration.server')
    return readRegistration(data)
  })

const getContestLanguages = createServerFn({ method: 'GET' }).handler(async () => {
  const { readContestLanguages } = await import('./registration.server')
  return readContestLanguages()
})

const putRegistration = createServerFn({ method: 'POST' })
  .inputValidator(registrationSaveSchema)
  .handler(async ({ data }) => {
    const { saveRegistration } = await import('./registration.server')
    return saveRegistration(data)
  })

const contestRegistrations = (contestId: string) => ['registration', contestId]

/** The signed-in viewer's registration for the contest. */
export const registrationQuery = (contestId: string) => queryOptions({
  ...perViewer,
  queryKey: contestRegistrations(contestId),
  queryFn: (): Promise<RegistrationRead> => getRegistration({ data: contestId }),
  staleTime: 30_000,
  retry: false,
})

/** Every language a contest without a language restriction accepts. */
export const contestLanguagesQuery = () => queryOptions({
  queryKey: ['contest-languages'],
  queryFn: (): Promise<Read<ImmersionLanguage[]>> => getContestLanguages(),
  staleTime: 300_000,
  retry: false,
})

/**
 * Registers the account that opened the form, or changes its languages. A save refreshes what the registration
 * changes: the registration itself, the standings, the contest's summary and logs, places in it and the account's
 * profile in it, logs a dropped language detached, the Joined list, the account's contest history and the contests the
 * activity forms offer.
 */
export function useSaveRegistration() {
  const queryClient = useQueryClient()

  return async (save: RegistrationSave): Promise<RegistrationResult> => {
    const { contestId, viewerId } = save
    return settleMutation(queryClient, putRegistration({ data: save }), registrationChanges(contestId, viewerId))
  }
}

export function registrationChanges(contestId: string, userId: string) {
  return {
    // The contest page and the log submission form both need the saved languages on their first render.
    refetchNow: [contestRegistrations(contestId), logKeys.ownerRegistrations(userId, userId)],
    // Dropping a language detaches its logs, which can move points on any board and change other participants' ranks.
    refetch: [
      leaderboardKeys.standings,
      contestActivityKeys.contestLogs(contestId),
      logKeys.logs,
      homeKeys.board(contestId),
      leaderboardKeys.contestEntries(contestId),
      contestActivityKeys.profile(contestId, userId),
      contestKeys.list({ kind: 'joined' }),
      profileKeys.statistics(userId),
      logKeys.options(userId),
    ],
  }
}

/**
 * The viewer and whether they have joined the contest, when there is one. A registration that can't be read counts as
 * not joined.
 */
export function useParticipation(contestId: string | undefined) {
  const { data: viewer } = useQuery(viewerQueryOptions())
  const registration = useQuery({
    ...registrationQuery(contestId ?? ''),
    enabled: contestId !== undefined && viewer?.status === 'signed-in',
  })
  return { viewer, registration: registration.data, registered: registration.data?.kind === 'registered' }
}
