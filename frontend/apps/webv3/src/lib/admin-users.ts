import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { adminKeys, adminOnly } from './admin-access'
import { settleMutation } from './mutation'
import type { Content, Read, Result } from './result'
import { viewerQueryOptions } from './session'
import { z } from './zod'

export const usersPageSize = 20

export type UserRole = 'admin' | 'banned' | 'user'

export interface AdminUser {
  id: string
  displayName: string
  email: string
  /** UTC calendar day, `YYYY-MM-DD`. */
  createdOn: string
  role: UserRole
}

/** An account as its page shows it: active, or deleted and shown read-only. */
export type UserAccount =
  | ActiveAccount
  | {
    state: 'deleted'
    id: string
    /** The label that replaced the name, such as `Deleted participant`. */
    displayName: string
    /** UTC calendar day, `YYYY-MM-DD`. */
    deletedOn: string
  }

/** An account that isn't deleted. Once its deletion is filed it is locked: its name and access can't change until it is gone. */
export type ActiveAccount = { state: 'active'; deletionFiled: boolean } & AdminUser

export interface UserPage {
  users: AdminUser[]
  total: number
}

/** A user's log as the Logs tab lists it, deleted ones included. */
export interface UserLog {
  id: string
  /** What its link reads: the description, or its language and activity when it has none or is NSFW. */
  name: string
  language: string
  /** Only the learner’s description takes this language, never a generated activity label. */
  descriptionCode: string | null
  activity: { id: number; name: string }
  /** The amount in its unit and the duration, such as `12 pages · 30 min`. */
  amount: string
  tags: string[]
  /** The description of a log tagged NSFW, which its name leaves out; null for any other log. */
  nsfwDescription: string | null
  score: number
  /** The contests it was submitted to, including withdrawn registrations and deleted contests. */
  contests: { id: string; title: string }[]
  /** RFC 3339 timestamp. */
  createdAt: string
  deleted: boolean
}

export interface UserLogPage {
  /** The page these logs are, counted from 1. */
  page: number
  logs: UserLog[]
  total: number
}

export const userLogsPageSize = 20

/** One sign-in as the Sign-ins tab lists it, with the browser, OS and method already in words. */
export interface UserSignIn {
  /** RFC 3339 timestamp. */
  signedInAt: string
  /** The family and major version, such as `Firefox 146`, or `Other browser`. */
  browser: string
  /** Such as `macOS`, or `Other OS`. */
  os: string
  method: 'Password' | 'Registration' | 'Password reset link'
  /** The client address, or null when none could be read. */
  ipAddress: string | null
  /** The raw User-Agent header, or null when the request had none. */
  userAgent: string | null
}

export interface UserSignInPage {
  /** The page these sign-ins are, counted from 1. */
  page: number
  signIns: UserSignIn[]
  /** The user's sign-ins in the last 90 days. */
  total: number
}

export const userSignInsPageSize = 20

export const userContestFilters = ['participating', 'organizing'] as const

export type UserContestFilter = (typeof userContestFilters)[number]

/** A contest as the Contests tab lists it. Official contests are listed whether or not they are private. */
interface UserContestBase {
  id: string
  title: string
  visibility: 'official' | 'private' | 'public'
}

export interface ParticipatingContest extends UserContestBase {
  /** The languages the user registered with, by name. */
  languages: string[]
  /** The user's place on the contest leaderboard, or null when it has none. */
  standing: { score: number; rank: number; tie: boolean } | null
}

export interface OrganizedContest extends UserContestBase {
  /** UTC calendar days, `YYYY-MM-DD`. */
  start: string
  end: string
  registered: number
}

/** One page of a user's contests under one filter, newest start first, with both filters' counts. */
export type UserContestPage = {
  /** The page these contests are, counted from 1. */
  page: number
  counts: Record<UserContestFilter, number>
} & (
  | { filter: 'participating'; contests: ParticipatingContest[] }
  | { filter: 'organizing'; contests: OrganizedContest[] }
)

export const userContestsPageSize = 20

/** A user in an audit event; `name` is null once their deletion has completed. */
export interface AuditUser {
  id: string
  name: string | null
}

export const auditCategories = ['all', 'bans', 'deletion'] as const

export type AuditCategory = (typeof auditCategories)[number]

/** A moderation action by or on a user, as the Audit log tab lists it. */
export interface AuditEvent {
  id: string
  /** RFC 3339 timestamp. */
  occurredAt: string
  action: 'ban_user' | 'unban_user' | 'request_account_deletion' | 'detach_log' | 'read_email' | 'rename_user'
  actor: AuditUser
  /** Who the action was taken on; null when the entry records none, such as an email read of an email with no recipient user. */
  subject: AuditUser | null
  reason: string | null
  /** A rename's old and new display name; null for other actions, once the renamed user is deleted, and from an API without renames. */
  rename: { from: string; to: string } | null
}

export interface AuditEventPage {
  /** The category these events are from. */
  category: AuditCategory
  /** The page these events are, counted from 1. */
  page: number
  /** Every category's count, whichever is open. */
  counts: Record<AuditCategory, number>
  events: AuditEvent[]
  /** The open category's count. */
  total: number
}

export const auditEventsPageSize = 20

/** A ban or the lifting of one, with the reason the audit log keeps. Administrators' roles never change here. */
export interface RoleChange {
  userId: string
  to: 'banned' | 'user'
  reason: string
}

export type RoleChangeResult = { ok: true } | { ok: false; reason: 'deletion-filed' | 'forbidden' | 'not-found' | 'unavailable' }

/** A new display name for an account, with an optional reason the audit log keeps. */
export interface Rename {
  userId: string
  displayName: string
  reason: string
}

export type RenameResult =
  | { ok: true }
  | { ok: false; reason: 'invalid-name' | 'rejected' | 'deletion-filed' | 'forbidden' | 'not-found' | 'unavailable' }

/** Why a display name is refused, under the API's rules for one: 2 to 32 characters once trimmed. */
export const displayNameProblem = (name: string) => {
  const length = Array.from(name.trim()).length
  if (length === 0) return 'Enter a display name.'
  if (length < 2 || length > 32) return 'Use 2 to 32 characters, not counting spaces at either end.'
  return undefined
}

/** An account deletion, confirmed with the account's email address as the administrator typed it. */
export interface DeletionRequest {
  userId: string
  email: string
  reason: string
}

export type DeletionRefusal =
  | 'confirmation_mismatch'
  | 'admin_account'
  | 'account_deletion_in_progress'
  | 'not_found'
  | 'rejected'
  | 'unauthorized'
  | 'forbidden'
  | 'unavailable'

/** The server function's answer. Its shape stays as deployed, so a tab opened before a release still reads it. */
export type DeletionAnswer = { kind: 'filed' } | { kind: 'refused'; reason: DeletionRefusal }
export type DeletionOutcome = Result<null, DeletionRefusal>

/** A raw response is the call's refusal, which settleMutation reads from the rejection. */
const deletionOutcome = (answer: DeletionAnswer): DeletionOutcome | Promise<never> => answer instanceof Response
  ? Promise.reject(answer)
  : answer.kind === 'filed' ? { ok: true, data: null } : { ok: false, reason: answer.reason }

/** How many characters a reason may have once trimmed, as the API counts them. */
export const reasonLimit = 1000

const reason = z.string().trim().min(1).refine(value => Array.from(value).length <= reasonLimit)

const getUserCount = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { readUserCount } = await import('./admin-users.server')
    return readUserCount()
  })

const getUsers = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ query: z.string().trim(), page: z.int().min(1) }))
  .handler(async ({ data }) => {
    const { readUsers } = await import('./admin-users.server')
    return readUsers(data.query, data.page)
  })

const getUser = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ id: z.guid() }))
  .handler(async ({ data }) => {
    const { readUser } = await import('./admin-users.server')
    return readUser(data.id)
  })

const getUserLogs = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ id: z.guid(), page: z.int().min(1) }))
  .handler(async ({ data }) => {
    const { readUserLogs } = await import('./admin-users.server')
    return readUserLogs(data.id, data.page)
  })

const getUserSignIns = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ id: z.guid(), page: z.int().min(1) }))
  .handler(async ({ data }) => {
    const { readUserSignIns } = await import('./admin-users.server')
    return readUserSignIns(data.id, data.page)
  })

const getUserContests = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ id: z.guid(), filter: z.enum(userContestFilters), page: z.int().min(1) }))
  .handler(async ({ data }) => {
    const { readUserContests } = await import('./admin-users.server')
    return readUserContests(data.id, data.filter, data.page)
  })

const getUserAuditEvents = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ id: z.guid(), category: z.enum(auditCategories), page: z.int().min(1) }))
  .handler(async ({ data }) => {
    const { readUserAuditEvents } = await import('./admin-users.server')
    return readUserAuditEvents(data.id, data.category, data.page)
  })

const changeRole = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(z.object({ userId: z.guid(), to: z.enum(['banned', 'user']), reason }))
  .handler(async ({ data }) => {
    const { saveRoleChange } = await import('./admin-users.server')
    return saveRoleChange(data)
  })

const renameUser = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(z.object({
    userId: z.guid(),
    displayName: z.string().refine(value => !displayNameProblem(value)),
    reason: z.string().trim().refine(value => Array.from(value).length <= reasonLimit),
  }))
  .handler(async ({ data }) => {
    const { saveRename } = await import('./admin-users.server')
    return saveRename(data)
  })

const fileDeletion = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(z.object({ userId: z.guid(), email: z.string(), reason }))
  .handler(async ({ data }) => {
    const { fileAccountDeletion } = await import('./admin-users.server')
    return fileAccountDeletion(data)
  })

const usersKey = [...adminKeys.all, 'users']
const userKey = [...adminKeys.all, 'user']
const userCountKey = [...adminKeys.all, 'user-count']
const userAuditKey = [...adminKeys.all, 'user-audit-events']
export const userContestsKey = [...adminKeys.all, 'user-contests']
export const userLogsKey = (id: string) => [...adminKeys.all, 'user-logs', id]

/** How many accounts Tadoku has. */
export const userCountQuery = () => queryOptions({
  queryKey: userCountKey,
  queryFn: (): Promise<Read<number>> => getUserCount(),
  staleTime: 30_000,
  retry: false,
})

/** One page of accounts, counted from 1, matching `query` on display name or email; every account without one. */
export const usersQuery = (query: string, page: number) => queryOptions({
  queryKey: [...usersKey, query, page],
  queryFn: (): Promise<Read<UserPage>> => getUsers({ data: { query, page } }),
  staleTime: 30_000,
  retry: false,
})

/** One account, active or deleted, or `not-found` when it never existed. */
export const userQuery = (id: string) => queryOptions({
  queryKey: [...userKey, id],
  queryFn: (): Promise<Content<UserAccount>> => getUser({ data: { id } }),
  staleTime: 30_000,
  retry: false,
})

/**
 * One page of a user's logs, counted from 1, newest first and deleted ones included. While another page of the same
 * user loads, the page before stays, so the pager keeps focus.
 */
export const userLogsQuery = (id: string, page: number) => queryOptions({
  queryKey: [...userLogsKey(id), page],
  queryFn: ({ signal }): Promise<Read<UserLogPage>> => getUserLogs({ data: { id, page }, signal }),
  placeholderData: (previous, query) => (query?.queryKey[2] === id ? previous : undefined),
  staleTime: 30_000,
  retry: false,
})

/** One page of a user's sign-ins in the last 90 days, counted from 1, newest first, keeping the page before as logs do. */
export const userSignInsQuery = (id: string, page: number) => queryOptions({
  queryKey: [...adminKeys.all, 'user-sign-ins', id, page],
  queryFn: (): Promise<Read<UserSignInPage>> => getUserSignIns({ data: { id, page } }),
  placeholderData: (previous, query) => (query?.queryKey[2] === id ? previous : undefined),
  staleTime: 30_000,
  retry: false,
})

/**
 * One page of a user's contests under a filter, counted from 1. Like the logs, the page before stays while the next
 * loads. A refusal reads the viewer again, which closes the admin pages once the session isn't an administrator's.
 */
export const userContestsQuery = (id: string, filter: UserContestFilter, page: number) => queryOptions({
  queryKey: [...userContestsKey, id, filter, page],
  queryFn: async ({ client }): Promise<Read<UserContestPage>> => {
    const answer: Read<UserContestPage> | Response = await getUserContests({ data: { id, filter, page } })
    if (!(answer instanceof Response)) return answer

    if (answer.status === 403) await client.invalidateQueries({ queryKey: viewerQueryOptions().queryKey })
    return { ok: false }
  },
  placeholderData: (previous, query) => (query?.queryKey[2] === id && query.queryKey[3] === filter ? previous : undefined),
  staleTime: 30_000,
  retry: false,
})

/**
 * One page of the moderation actions by and on a user, counted from 1, newest first, in one category. While another
 * page or category of the same user loads, the last page that loaded stays, so the counts and pager keep their place;
 * the tab shows another category's rows as loading. A refusal reads the viewer again, as the Contests tab's does.
 */
export const userAuditEventsQuery = (id: string, category: AuditCategory, page: number) => queryOptions({
  queryKey: [...userAuditKey, id, category, page],
  queryFn: async ({ client }): Promise<Read<AuditEventPage>> => {
    const answer: Read<AuditEventPage> | Response = await getUserAuditEvents({ data: { id, category, page } })
    if (!(answer instanceof Response)) return answer

    if (answer.status === 403) await client.invalidateQueries({ queryKey: viewerQueryOptions().queryKey })
    return { ok: false }
  },
  // A failed read stands in for nothing: the next one shows loading rows, not the old error.
  placeholderData: (previous, query) => (previous?.ok && query?.queryKey[2] === id ? previous : undefined),
  staleTime: 30_000,
  retry: false,
})

/** Bans an account or lifts its ban, then rereads every user list, account and audit log. */
export function useChangeRole() {
  const queryClient = useQueryClient()
  return async (change: RoleChange): Promise<RoleChangeResult> =>
    settleMutation(queryClient, changeRole({ data: change }), { refetch: [usersKey, userKey, userAuditKey] })
}

/** Changes an account's display name, then rereads every user list, account and audit log. */
export function useRenameUser() {
  const queryClient = useQueryClient()
  return async (rename: Rename): Promise<RenameResult> =>
    settleMutation(queryClient, renameUser({ data: rename }), { refetch: [usersKey, userKey, userAuditKey] })
}

/**
 * Files an account deletion. Every answer, a failed call included, resolves to an outcome. A filing rereads the lists
 * and audit logs, and marks the open account filed instead of rereading it, so its confirmation stays on screen while
 * the worker deletes it.
 */
export function useFileDeletion() {
  const queryClient = useQueryClient()
  return async (request: DeletionRequest): Promise<DeletionOutcome> => {
    const outcome = await settleMutation(queryClient, fileDeletion({ data: request }).then(deletionOutcome), { refetch: [usersKey, userCountKey, userAuditKey] })
    if (outcome.ok) {
      const { queryKey } = userQuery(request.userId)
      // A read that began before the filing would answer with the account unlocked.
      await queryClient.cancelQueries({ queryKey, exact: true })
      queryClient.setQueryData(queryKey, read =>
        read?.kind === 'found' && read.data.state === 'active' ? { ...read, data: { ...read.data, deletionFiled: true } } : read)
    }
    return outcome
  }
}
