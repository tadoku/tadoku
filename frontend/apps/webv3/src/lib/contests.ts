import { queryOptions, skipToken, useQueryClient, type QueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import type { ImmersionContest, ImmersionContestConfigurationOptions } from 'api-client'
import { z } from './zod'
import { newContestSchema, type NewContest } from './contest-form'
import type { Identified } from './home'
import type { LogFailure } from './logs'
import { settleMutation } from './mutation'
import type { Read, Result } from './result'
import { perViewer, viewerQueryOptions, type Viewer } from './session'

/**
 * Which contests a list holds. An organizer's list holds the community contests one account created; the joined list
 * every contest the signed-in account registered for, which the API reads from the session.
 */
export type ContestListScope =
  | { kind: 'official' }
  | { kind: 'community' }
  | { kind: 'organizer'; userId: string }
  | { kind: 'joined' }

export const contestsPageSize = 25
export const contestCreationLimits = 'Once your account is 28 days old, you can create up to 12 contests a year.'

/** The collection tabs. Organizing keeps the legacy My contests address. */
export type ContestCollection = 'official' | 'community' | 'joined' | 'organizing'

/** A collection as a page shows it. */
export type ContestView = { collection: ContestCollection }

export const contestsHref = {
  official: (page = 1) => `/contests/official/${page}`,
  community: (page = 1) => `/contests/user-contests/${page}`,
  joined: (page = 1) => `/contests/joined/${page}`,
  organizing: (page = 1) => `/contests/my-contests/${page}`,
}

/** The address of a view's page `page`. */
export const viewHref = (view: ContestView, page = 1) => contestsHref[view.collection](page)

export interface ContestList {
  /** In the API's order, newest first. */
  contests: Identified<ImmersionContest>[]
  total: number
  /**
   * Language names by code and activity names by ID, read for community and organizer lists when the visitor sends a
   * session cookie; null otherwise or when they can't be read. Screens show them to signed-in viewers only.
   */
  names: { languages: Record<string, string>; activities: Record<string, string> } | null
}

const listInput = z.object({
  scope: z.discriminatedUnion('kind', [
    z.object({ kind: z.literal('official') }),
    z.object({ kind: z.literal('community') }),
    z.object({ kind: z.literal('organizer'), userId: z.guid() }),
    z.object({ kind: z.literal('joined') }),
  ]),
  page: z.int().min(1),
})

const getContests = createServerFn({ method: 'GET' })
  .inputValidator(listInput)
  .handler(async ({ data }) => {
    const { readContests } = await import('./contests.server')
    return readContests(data.scope, data.page)
  })

const getCanCreateContest = createServerFn({ method: 'GET' }).handler(async () => {
  const { readCanCreateContest } = await import('./contests.server')
  return readCanCreateContest()
})

const getCanModerateContest = createServerFn({ method: 'GET' })
  .inputValidator(z.object({ contestId: z.guid(), ownerId: z.guid() }))
  .handler(async ({ data }) => {
    const { readCanModerateContest } = await import('./contests.server')
    return readCanModerateContest(data.contestId, data.ownerId)
  })

/** Key prefixes of contest lists and the creation permission, for the changes that alter them. */
export const contestKeys = {
  /** Every page of every list. */
  lists: ['contests'],
  list: (scope: ContestListScope) => [...contestKeys.lists, scope],
  canCreate: ['can-create-contest'],
  editor: ['contest-editor'],
}

/**
 * One page of a contest list, counted from 1, as the viewer sees it: the API adds a signed-in account's own private
 * contests, and every private contest for administrators.
 */
export const contestsQuery = (scope: ContestListScope, page: number) => queryOptions({
  ...perViewer,
  queryKey: [...contestKeys.list(scope), page],
  queryFn: (): Promise<Read<ContestList>> => getContests({ data: { scope, page } }),
  staleTime: 30_000,
  retry: false,
})

/** Whether the signed-in viewer may create a contest, which shows the create action. */
export const canCreateContestQuery = () => queryOptions({
  ...perViewer,
  queryKey: contestKeys.canCreate,
  queryFn: (): Promise<boolean> => getCanCreateContest(),
  staleTime: 30_000,
  retry: false,
})

export const canModerateContestQuery = (contestId: string, accountId: string | undefined) => queryOptions({
  queryKey: ['can-moderate-contest', contestId, accountId],
  queryFn: accountId ? () => getCanModerateContest({ data: { contestId, ownerId: accountId } }) : skipToken,
  gcTime: 0,
  retry: false,
})

/** The list a view shows this viewer; null for the viewer's own lists while they have no account. */
export function contestScope(view: ContestView, viewer: Viewer | undefined): ContestListScope | null {
  if (view.collection === 'official' || view.collection === 'community') return { kind: view.collection }
  if (!viewer || !('userId' in viewer)) return null
  return view.collection === 'joined' ? { kind: 'joined' } : { kind: 'organizer', userId: viewer.userId }
}

/** Prefetches a view's page and, for signed-in viewers, whether they may create contests. */
export async function loadContests(queryClient: QueryClient, view: ContestView, page: number) {
  // Official and community lists don't depend on who is looking, so they start before the viewer is known.
  const publicScope = contestScope(view, undefined)
  const [viewer] = await Promise.all([
    queryClient.ensureQueryData(viewerQueryOptions()),
    publicScope ? queryClient.ensureQueryData(contestsQuery(publicScope, page)) : null,
  ])
  const scope = publicScope ? null : contestScope(view, viewer)
  await Promise.all([
    scope ? queryClient.ensureQueryData(contestsQuery(scope, page)) : null,
    viewer.status === 'signed-in' ? queryClient.ensureQueryData(canCreateContestQuery()) : null,
  ])
}

/**
 * Whether the signed-in viewer may create a contest, and the languages and activities to offer when they may. The API
 * checks account age and the yearly limit for members.
 */
export type ContestEditor =
  | { kind: 'allowed'; options: ImmersionContestConfigurationOptions }
  | { kind: 'forbidden' }
  | { kind: 'signed-out' }
  | { kind: 'unavailable' }

// Named for the account it takes, so a tab from a build before accountId gets the outdated-build reload, not a validation error.
const getAccountContestEditor = createServerFn({ method: 'GET' })
  .inputValidator(z.guid())
  .handler(async ({ data }) => {
    const { readContestEditor } = await import('./contests.server')
    return readContestEditor(data)
  })

export type CreateContestResult = Result<string, LogFailure> | { ok: false; reason: 'invalid-deadline'; message: string }

const createContest = createServerFn({ method: 'POST' })
  .inputValidator(newContestSchema)
  .handler(async ({ data }) => {
    const { saveContest } = await import('./contests.server')
    return saveContest(data)
  })

/** The contest form for the account that started the draft; its options don't change while that draft is open. */
export const contestEditorQuery = (accountId: string) => queryOptions({
  queryKey: [...contestKeys.editor, accountId],
  queryFn: (): Promise<ContestEditor> => getAccountContestEditor({ data: accountId }),
  retry: false,
  staleTime: Infinity,
  refetchOnWindowFocus: ({ state }) => state.data?.kind === 'forbidden' ? 'always' : true,
})

/**
 * Creates a contest for the account that started the draft and answers its ID. A created contest marks contest lists
 * and creation permissions stale; a refusal because the session ended or another account signed in refreshes the
 * viewer. A failed request is `unavailable`, because the contest may or may not exist.
 */
export function useCreateContest() {
  const queryClient = useQueryClient()

  // Lists gain the contest and the allowance shrinks; refetch them when next shown, not under the open form.
  return async (contest: NewContest): Promise<CreateContestResult> =>
    settleMutation(queryClient, createContest({ data: contest }), {
      stale: [contestKeys.lists, contestKeys.canCreate, contestKeys.editor],
    })
}
