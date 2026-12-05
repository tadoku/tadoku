import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { adminKeys, adminOnly } from './admin-access'
import { settleMutation, unanswered } from './mutation'
import type { Content, Read } from './result'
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

export interface UserPage {
  users: AdminUser[]
  total: number
}

/** A user's log as the Logs tab lists it, deleted ones included. */
export interface UserLog {
  id: string
  /** RFC 3339 timestamp. */
  createdAt: string
  activity: string
  description: string
  language: string
  /** The amount in its unit and the duration, such as `12 pages · 30 min`. */
  amount: string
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

/** A ban or the lifting of one, with the reason the audit log keeps. Administrators' roles never change here. */
export interface RoleChange {
  userId: string
  to: 'banned' | 'user'
  reason: string
}

export type RoleChangeResult = { ok: true } | { ok: false; reason: 'forbidden' | 'not-found' | 'unavailable' }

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

export type DeletionOutcome = { kind: 'filed' } | { kind: 'refused'; reason: DeletionRefusal }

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

const changeRole = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(z.object({ userId: z.guid(), to: z.enum(['banned', 'user']), reason }))
  .handler(async ({ data }) => {
    const { saveRoleChange } = await import('./admin-users.server')
    return saveRoleChange(data)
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

/** One account, or `not-found` once it is deleted or never existed. */
export const userQuery = (id: string) => queryOptions({
  queryKey: [...userKey, id],
  queryFn: (): Promise<Content<AdminUser>> => getUser({ data: { id } }),
  staleTime: 30_000,
  retry: false,
})

/**
 * One page of a user's logs, counted from 1, newest first and deleted ones included. While another page of the same
 * user loads, the page before stays, so the pager keeps focus.
 */
export const userLogsQuery = (id: string, page: number) => queryOptions({
  queryKey: [...adminKeys.all, 'user-logs', id, page],
  queryFn: (): Promise<Read<UserLogPage>> => getUserLogs({ data: { id, page } }),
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

/** Bans an account or lifts its ban, then rereads every user list and account. */
export function useChangeRole() {
  const queryClient = useQueryClient()
  return async (change: RoleChange): Promise<RoleChangeResult> =>
    settleMutation(queryClient, changeRole({ data: change }), { refetch: [usersKey, userKey] })
}

/**
 * Files an account deletion. Every answer, a failed call included, resolves to an outcome. A filing rereads the lists
 * but not the open account, so its confirmation stays on screen while the worker deletes it.
 */
export function useFileDeletion() {
  const queryClient = useQueryClient()
  return async (request: DeletionRequest): Promise<DeletionOutcome> => {
    const outcome = await fileDeletion({ data: request }).then(
      (answer: DeletionOutcome | Response): DeletionOutcome =>
        answer instanceof Response ? { kind: 'refused', reason: unanswered(answer) } : answer,
      (failure: unknown): DeletionOutcome => ({ kind: 'refused', reason: unanswered(failure) }),
    )
    if (outcome.kind === 'filed') {
      await Promise.all([usersKey, userCountKey].map(queryKey => queryClient.invalidateQueries({ queryKey })))
    }
    return outcome
  }
}
