import { authzRoleUpdate, immersionProfileListLogs, profileAccountDeletionCreate, profileUserFindById, profileUserSignInsList, profileUsersList, zProfileErrorResponse } from 'api-client'
import type { ProfileSignIn, ProfileUserListEntry } from 'api-client'
import type { AdminUser, DeletionOutcome, DeletionRefusal, DeletionRequest, RoleChange, RoleChangeResult, UserLogPage, UserPage, UserSignIn, UserSignInPage } from './admin-users'
import { userLogsPageSize, userSignInsPageSize, usersPageSize } from './admin-users'
import { formatTracking } from './format'
import type { Content, Read } from './result'
import { sessionCookie, sessionRequest } from './session.server'

const failed = { data: undefined, error: undefined, response: undefined }

export async function readUserCount(): Promise<Read<number>> {
  const { data } = await profileUsersList({
    ...sessionRequest('profileUsersList', sessionCookie()),
    query: { page_size: 1, page: 0 },
  }).catch(() => failed)
  return data ? { ok: true, data: data.total_size } : { ok: false }
}

const roles = new Set<string>(['admin', 'banned'])

export async function readUsers(query: string, page: number): Promise<Read<UserPage>> {
  const { data } = await profileUsersList({
    ...sessionRequest('profileUsersList', sessionCookie()),
    query: { page_size: usersPageSize, page: page - 1, ...(query ? { query } : {}) },
  }).catch(() => failed)
  if (!data) return { ok: false }

  return { ok: true, data: { users: data.users.map(adminUser), total: data.total_size } }
}

export async function readUser(id: string): Promise<Content<AdminUser>> {
  const { data, response } = await profileUserFindById({
    ...sessionRequest('profileUserFindById', sessionCookie()),
    path: { id },
  }).catch(() => failed)
  if (data) return { kind: 'found', data: adminUser(data) }
  return response?.status === 404 ? { kind: 'not-found' } : { kind: 'unavailable' }
}

export async function readUserLogs(id: string, page: number): Promise<Read<UserLogPage>> {
  // Only administrators may include deleted logs; the API refuses anyone else with 403, which reads as a failure here.
  const { data } = await immersionProfileListLogs({
    ...sessionRequest('immersionProfileListLogs', sessionCookie()),
    path: { user_id: id },
    query: { include_deleted: true, page_size: userLogsPageSize, page: page - 1 },
  }).catch(() => failed)
  if (!data) return { ok: false }

  return {
    ok: true,
    data: {
      page,
      total: data.total_size,
      logs: data.logs.map(log => ({
        id: log.id,
        createdAt: log.created_at,
        activity: log.activity.name,
        description: log.description ?? '',
        language: log.language.name,
        amount: formatTracking(log),
        deleted: log.deleted,
      })),
    },
  }
}

export async function readUserSignIns(id: string, page: number): Promise<Read<UserSignInPage>> {
  const { data } = await profileUserSignInsList({
    ...sessionRequest('profileUserSignInsList', sessionCookie()),
    path: { id },
    query: { page_size: userSignInsPageSize, page: page - 1 },
  }).catch(() => failed)
  if (!data) return { ok: false }

  return { ok: true, data: { page, total: data.total_size, signIns: data.sign_ins.map(signIn) } }
}

const browsers: Record<ProfileSignIn['browser'], string> = {
  chrome: 'Chrome',
  edge: 'Edge',
  firefox: 'Firefox',
  safari: 'Safari',
  opera: 'Opera',
  samsung_internet: 'Samsung Internet',
  other: 'Other browser',
}

const systems: Record<ProfileSignIn['os'], string> = {
  windows: 'Windows',
  macos: 'macOS',
  ios: 'iOS',
  android: 'Android',
  chromeos: 'ChromeOS',
  linux: 'Linux',
  other: 'Other OS',
}

const methods: Record<ProfileSignIn['method'], UserSignIn['method']> = {
  password: 'Password',
  registration: 'Registration',
  recovery_link: 'Password reset link',
}

const signIn = (entry: ProfileSignIn): UserSignIn => ({
  signedInAt: entry.signed_in_at,
  browser: entry.browser_major_version === null || entry.browser === 'other'
    ? browsers[entry.browser]
    : `${browsers[entry.browser]} ${entry.browser_major_version}`,
  os: systems[entry.os],
  method: methods[entry.method],
  ipAddress: entry.ip_address,
  userAgent: entry.user_agent,
})

const adminUser = (user: ProfileUserListEntry): AdminUser => ({
  id: user.id,
  displayName: user.display_name,
  email: user.email,
  createdOn: user.created_at.slice(0, 10),
  // The API names every other account `user` or leaves the role out.
  role: user.role && roles.has(user.role) ? user.role as AdminUser['role'] : 'user',
})

export async function saveRoleChange({ userId, to, reason }: RoleChange): Promise<RoleChangeResult> {
  const { response } = await authzRoleUpdate({
    ...sessionRequest('authzRoleUpdate', sessionCookie()),
    path: { id: userId },
    body: { role: to, reason },
  }).catch(() => failed)
  if (response?.ok) return { ok: true }
  if (response?.status === 403) return { ok: false, reason: 'forbidden' }
  if (response?.status === 404) return { ok: false, reason: 'not-found' }
  return { ok: false, reason: 'unavailable' }
}

const refusalByStatus: Partial<Record<number, DeletionRefusal>> = {
  400: 'rejected',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
}

export async function fileAccountDeletion({ userId, email, reason }: DeletionRequest): Promise<DeletionOutcome> {
  const { error, response } = await profileAccountDeletionCreate({
    ...sessionRequest('profileAccountDeletionCreate', sessionCookie()),
    path: { id: userId },
    body: { email, reason },
  }).catch(() => failed)
  if (response?.ok) return { kind: 'filed' }

  const status = response?.status
  if (status === 400 && typeof error === 'object' && error !== null && 'error' in error && error.error === 'confirmation_mismatch') {
    return { kind: 'refused', reason: 'confirmation_mismatch' }
  }
  const coded = zProfileErrorResponse.safeParse(error)
  if (status === 409 && coded.success) return { kind: 'refused', reason: coded.data.error }
  return { kind: 'refused', reason: (status && refusalByStatus[status]) || 'unavailable' }
}
