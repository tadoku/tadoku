import { profileOAuthAppFind, profileOAuthAppList, profileOAuthAppModerate } from 'api-client'
import type { ProfileOAuthApp } from 'api-client'
import type { AdminApp, AdminAppDetail, Moderation, ModerationResult } from './admin-apps'
import type { Content } from './result'
import { sessionCookie, sessionRequest } from './session.server'

const failed = { data: undefined, error: undefined, response: undefined }

const adminApp = (app: ProfileOAuthApp): AdminApp => ({
  id: app.id,
  name: app.name,
  owner: { id: app.owner.id, name: app.owner.display_name },
  scopes: app.scopes,
  status: app.status,
  connectedUsers: app.connected_users,
  createdAt: app.created_at,
})

export async function readApps(): Promise<Content<AdminApp[]>> {
  const { data, response } = await profileOAuthAppList(sessionRequest('profileOAuthAppList', sessionCookie()))
    .catch(() => failed)
  if (data) return { kind: 'found', data: data.apps.map(adminApp) }
  return response?.status === 404 ? { kind: 'not-found' } : { kind: 'unavailable' }
}

export async function readApp(id: string): Promise<Content<AdminAppDetail>> {
  const { data, response } = await profileOAuthAppFind({
    ...sessionRequest('profileOAuthAppFind', sessionCookie()),
    path: { id },
  }).catch(() => failed)
  if (!data) return response?.status === 404 ? { kind: 'not-found' } : { kind: 'unavailable' }

  return {
    kind: 'found',
    data: {
      ...adminApp(data),
      clientId: data.client_id,
      hasSecret: data.has_secret,
      redirectUris: data.redirect_uris,
      ownerJoinedAt: data.joined_at,
      moderation: data.moderation ?? null,
      lastUsedAt: data.last_used_at ?? null,
      logsThisWeek: data.logs_this_week,
      history: data.history.map(event => ({
        id: event.id,
        occurredAt: event.occurred_at,
        action: event.action,
        actor: { id: event.actor.id, name: event.actor.display_name },
        reason: event.reason ?? null,
      })),
    },
  }
}

export async function saveModeration({ appId, action, reason }: Moderation): Promise<ModerationResult> {
  const { response } = await profileOAuthAppModerate({
    ...sessionRequest('profileOAuthAppModerate', sessionCookie()),
    path: { id: appId },
    body: { action, ...(reason ? { reason } : {}) },
  }).catch(() => failed)
  if (response?.ok) return { ok: true }
  if (response?.status === 400) return { ok: false, reason: 'rejected' }
  if (response?.status === 401 || response?.status === 403) return { ok: false, reason: 'forbidden' }
  if (response?.status === 404) return { ok: false, reason: 'not-found' }
  if (response?.status === 409) return { ok: false, reason: 'status-changed' }
  return { ok: false, reason: 'unavailable' }
}
