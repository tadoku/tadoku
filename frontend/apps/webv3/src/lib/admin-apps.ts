import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { adminKeys, adminOnly } from './admin-access'
import { reasonLimit } from './admin-users'
import { countLabel } from './format'
import { settleMutation } from './mutation'
import type { Content } from './result'
import { stringifySearch } from './search'
import { z } from './zod'

export type AppStatus = 'needs_review' | 'approved' | 'suspended' | 'rejected'
export type AppScope = 'profile:read' | 'logs:read' | 'logs:write'

/** What each permission lets an app do, in the consent screen's words. */
export const scopeWords: Record<AppScope, string> = {
  'profile:read': 'See display name and user ID',
  'logs:read': 'Read and export logs',
  'logs:write': 'Add, edit and delete logs',
}

/** An app's permissions in consent words, always in the order of `scopeWords`. */
export const permissions = (scopes: AppScope[]) =>
  (Object.keys(scopeWords) as AppScope[]).filter(scope => scopes.includes(scope)).map(scope => scopeWords[scope])

/** The list's filters in order; Needs review is the default, which the address leaves out. */
export const appFilters = [
  { id: 'needs_review', label: 'Needs review' },
  { id: 'approved', label: 'Approved' },
  { id: 'suspended', label: 'Suspended' },
  { id: 'rejected', label: 'Rejected' },
  { id: 'all', label: 'All' },
] as const

export type AppFilter = (typeof appFilters)[number]['id']

/** Users connected, against the 25-user limit while Tadoku hasn't reviewed the app. */
export const connectedLabel = (app: Pick<AdminApp, 'status' | 'connectedUsers'>) =>
  app.status === 'needs_review' ? `${app.connectedUsers} of 25 users connected` : countLabel(app.connectedUsers, 'user')

/** The address of the list, or of one app, with the list's filter and search. */
export const appsHref = (search: { status?: Exclude<AppFilter, 'needs_review'>; q?: string }, id?: string) =>
  `/admin/apps${id ? `/${id}` : ''}${stringifySearch({ ...(search.status ? { status: search.status } : {}), ...(search.q ? { q: search.q } : {}) })}`

/** An OAuth app as the Applications list shows it. */
export interface AdminApp {
  id: string
  name: string
  owner: { id: string; name: string }
  scopes: AppScope[]
  status: AppStatus
  connectedUsers: number
  /** RFC 3339 timestamp. */
  createdAt: string
}

/** One app with its setup, use and audit history, newest first. */
export interface AdminAppDetail extends AdminApp {
  clientId: string
  hasSecret: boolean
  redirectUris: string[]
  /** RFC 3339 timestamp of the owner's account creation. */
  ownerJoinedAt: string
  /** A suspension's or rejection's time and reason, which the owner sees too. */
  moderation: { at: string; reason: string } | null
  /** RFC 3339 timestamp of the latest use of any connection, or null when none was used. */
  lastUsedAt: string | null
  logsThisWeek: number
  history: AppEvent[]
}

export interface AppEvent {
  id: string
  /** RFC 3339 timestamp. */
  occurredAt: string
  action: 'create_oauth_app' | 'update_oauth_app' | 'regenerate_oauth_app_secret' | 'approve_oauth_app' | 'suspend_oauth_app'
    | 'unsuspend_oauth_app' | 'reject_oauth_app'
  /** Who did it; `name` is null once their account is deleted. */
  actor: { id: string; name: string | null }
  reason: string | null
}

export type AppAction = 'approve' | 'suspend' | 'unsuspend' | 'reject' | 'delete'

export interface Moderation {
  appId: string
  action: AppAction
  reason: string
}

export type ModerationResult =
  | { ok: true }
  | { ok: false; reason: 'status-changed' | 'rejected' | 'forbidden' | 'not-found' | 'unavailable' }

const getApps = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { readApps } = await import('./admin-apps.server')
    return readApps()
  })

const getApp = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ id: z.guid() }))
  .handler(async ({ data }) => {
    const { readApp } = await import('./admin-apps.server')
    return readApp(data.id)
  })

const moderateApp = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(z.object({
    appId: z.guid(),
    action: z.enum(['approve', 'suspend', 'unsuspend', 'reject', 'delete']),
    reason: z.string().trim().refine(value => Array.from(value).length <= reasonLimit),
  }))
  .handler(async ({ data }) => {
    const { saveModeration } = await import('./admin-apps.server')
    return saveModeration(data)
  })

const appsKey = [...adminKeys.all, 'apps']
const appKey = [...adminKeys.all, 'app']

/** Every app, newest first; `not-found` while the oauth-apps flag is off for the administrator. */
export const appsQuery = () => queryOptions({
  queryKey: appsKey,
  queryFn: (): Promise<Content<AdminApp[]>> => getApps(),
  staleTime: 30_000,
  retry: false,
})

/** One app; `not-found` when it doesn't exist or the oauth-apps flag is off. */
export const appQuery = (id: string) => queryOptions({
  queryKey: [...appKey, id],
  queryFn: (): Promise<Content<AdminAppDetail>> => getApp({ data: { id } }),
  staleTime: 30_000,
  retry: false,
})

/** Approves, suspends, unsuspends, rejects or deletes an app, then rereads the list and the open app. */
export function useModerateApp() {
  const queryClient = useQueryClient()
  return async (moderation: Moderation): Promise<ModerationResult> =>
    settleMutation(queryClient, moderateApp({ data: moderation }), moderation.action === 'delete'
      ? { refetch: [appsKey], remove: [[...appKey, moderation.appId]] }
      : { refetch: [appsKey, appKey] })
}
