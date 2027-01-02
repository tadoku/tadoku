import {
  authzRoleUpdate,
  immersionLanguageList,
  immersionProfileListLogs,
  profileAccountDeletionCreate,
  profileUserAuditEventsList,
  profileUserContestsOrganizing,
  profileUserContestsParticipating,
  profileUserDisplayNameUpdate,
  profileUserFindById,
  profileUserSignInsList,
  profileUsersList,
  zProfileErrorResponse,
} from 'api-client'
import type { ProfileSignIn, ProfileUserListEntry } from 'api-client'
import type {
  AdminUser,
  AuditCategory,
  AuditEventPage,
  DeletionAnswer,
  DeletionRefusal,
  DeletionRequest,
  Rename,
  RenameResult,
  RoleChange,
  RoleChangeResult,
  UserContestFilter,
  UserContestPage,
  UserLogPage,
  UserPage,
  UserAccount,
  UserSignIn,
  UserSignInPage,
} from './admin-users'
import { auditEventsPageSize, userContestsPageSize, userLogsPageSize, userSignInsPageSize, usersPageSize } from './admin-users'
import { formatTracking, isNsfw, logName } from './format'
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

export async function readUser(id: string): Promise<Content<UserAccount>> {
  const { data, response } = await profileUserFindById({
    ...sessionRequest('profileUserFindById', sessionCookie()),
    path: { id },
  }).catch(() => failed)
  if (data?.state === 'deleted') {
    return {
      kind: 'found',
      data: { state: 'deleted', id: data.id, displayName: data.display_name, deletedOn: data.deleted_at.slice(0, 10) },
    }
  }
  if (data) return { kind: 'found', data: { state: 'active', ...adminUser(data), deletionFiled: data.deletion_filed === true } }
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
        name: logName(log),
        language: log.language.name,
        descriptionCode: log.description ? log.language.code : null,
        activity: { id: log.activity.id, name: log.activity.name },
        amount: formatTracking(log),
        tags: log.tags,
        nsfwDescription: log.description && isNsfw(log) ? log.description : null,
        score: log.score,
        contests: (log.registrations ?? []).map(registration => ({ id: registration.contest_id, title: registration.title })),
        createdAt: log.created_at,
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

const visibility = (contest: { official: boolean; private: boolean }) =>
  contest.official ? 'official' as const : contest.private ? 'private' as const : 'public' as const

/** The API's refusal of a read, passed on as `adminOnly` refuses a call, so the page treats both alike. */
const refused = () => new Response('Forbidden', { status: 403, headers: { 'Cache-Control': 'private, no-store', Vary: 'Cookie' } })

/** Throws a 403 response when the API refuses the session, as for a user whose administrator role was taken away. */
export async function readUserContests(id: string, filter: UserContestFilter, page: number): Promise<Read<UserContestPage>> {
  const request = { path: { id }, query: { page_size: userContestsPageSize, page: page - 1 } }
  if (filter === 'organizing') {
    const { data, response } = await profileUserContestsOrganizing({
      ...sessionRequest('profileUserContestsOrganizing', sessionCookie()),
      ...request,
    }).catch(() => failed)
    if (response?.status === 403) throw refused()
    if (!data) return { ok: false }

    return {
      ok: true,
      data: {
        filter,
        page,
        counts: data.counts,
        contests: data.contests.map(contest => ({
          id: contest.id,
          title: contest.title,
          visibility: visibility(contest),
          start: contest.contest_start,
          end: contest.contest_end,
          registered: contest.registered_count,
        })),
      },
    }
  }

  // A failed language read leaves the codes in place of the names rather than failing the tab.
  const [{ data, response }, languages] = await Promise.all([
    profileUserContestsParticipating({
      ...sessionRequest('profileUserContestsParticipating', sessionCookie()),
      ...request,
    }).catch(() => failed),
    immersionLanguageList(sessionRequest('immersionLanguageList', sessionCookie())).catch(() => failed),
  ])
  if (response?.status === 403) throw refused()
  if (!data) return { ok: false }

  const names = new Map(languages.data?.languages.map(language => [language.code, language.name]))
  return {
    ok: true,
    data: {
      filter,
      page,
      counts: data.counts,
      contests: data.contests.map(contest => ({
        id: contest.id,
        title: contest.title,
        visibility: visibility(contest),
        languages: contest.language_codes.map(code => names.get(code) ?? code),
        standing: contest.standing && { score: contest.standing.score, rank: contest.standing.rank, tie: contest.standing.is_tie },
      })),
    },
  }
}

/** Throws a 403 response when the API refuses the session, as the contests read does. */
export async function readUserAuditEvents(id: string, category: AuditCategory, page: number): Promise<Read<AuditEventPage>> {
  const { data, response } = await profileUserAuditEventsList({
    ...sessionRequest('profileUserAuditEventsList', sessionCookie()),
    path: { id },
    query: { category, include_log_corrections: true, page_size: auditEventsPageSize, page: page - 1 },
  }).catch(() => failed)
  if (response?.status === 403) throw refused()
  if (!data) return { ok: false }

  const user = (user: { id: string; display_name: string | null }) => ({ id: user.id, name: user.display_name })
  return {
    ok: true,
    data: {
      category,
      page,
      counts: data.counts,
      total: data.total_size,
      events: data.events.map(event => ({
        id: event.id,
        occurredAt: event.occurred_at,
        action: event.action,
        actor: user(event.actor),
        subject: event.subject ? user(event.subject) : null,
        reason: event.reason,
        rename: event.rename ?? null,
      })),
    },
  }
}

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
  if (response?.status === 401 || response?.status === 403) return { ok: false, reason: 'forbidden' }
  if (response?.status === 404) return { ok: false, reason: 'not-found' }
  if (response?.status === 409) return { ok: false, reason: 'deletion-filed' }
  return { ok: false, reason: 'unavailable' }
}

export async function saveRename({ userId, displayName, reason }: Rename): Promise<RenameResult> {
  const { error, response } = await profileUserDisplayNameUpdate({
    ...sessionRequest('profileUserDisplayNameUpdate', sessionCookie()),
    path: { id: userId },
    body: { display_name: displayName, ...(reason ? { reason } : {}) },
  }).catch(() => failed)
  if (response?.ok) return { ok: true }
  if (response?.status === 400) {
    const invalidName = typeof error === 'object' && error !== null && 'error' in error && error.error === 'invalid_display_name'
    return { ok: false, reason: invalidName ? 'invalid-name' : 'rejected' }
  }
  if (response?.status === 401 || response?.status === 403) return { ok: false, reason: 'forbidden' }
  if (response?.status === 404) return { ok: false, reason: 'not-found' }
  if (response?.status === 409) return { ok: false, reason: 'deletion-filed' }
  return { ok: false, reason: 'unavailable' }
}

const refusalByStatus: Partial<Record<number, DeletionRefusal>> = {
  400: 'rejected',
  401: 'unauthorized',
  403: 'forbidden',
  404: 'not_found',
}

export async function fileAccountDeletion({ userId, email, reason }: DeletionRequest): Promise<DeletionAnswer> {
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
