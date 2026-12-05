import {
  contentAnnouncementCreate,
  contentAnnouncementDelete,
  contentAnnouncementFindById,
  contentAnnouncementList,
  contentAnnouncementUpdate,
  type ContentAnnouncement,
} from 'api-client'
import type { AdminAnnouncement, AnnouncementPage, AnnouncementSave } from './admin-announcements'
import { announcementPageSize } from './admin-announcements'
import type { ContentWriteResult } from './admin-content'
import type { Content, Read } from './result'
import { sessionCookie, sessionRequest } from './session.server'

const failed = { data: undefined, error: undefined, response: undefined }
const session = <Operation extends Parameters<typeof sessionRequest>[0]>(operation: Operation) =>
  sessionRequest(operation, sessionCookie())

const announcement = ({ id, title, content, style, href, starts_at, ends_at }: ContentAnnouncement): AdminAnnouncement | undefined =>
  id ? { id, title, content, style, href: href || null, startsAt: starts_at, endsAt: ends_at } : undefined

export async function readAnnouncementList(namespace: string, page: number): Promise<Read<AnnouncementPage>> {
  const { data } = await contentAnnouncementList({
    ...session('contentAnnouncementList'),
    path: { namespace },
    query: { page_size: announcementPageSize, page: page - 1 },
  }).catch(() => failed)
  if (!data) return { ok: false }
  return { ok: true, data: { announcements: data.announcements.map(announcement).filter(each => each !== undefined), total: data.total_size, readAt: Date.now() } }
}

export async function readAnnouncement(namespace: string, id: string): Promise<Content<AdminAnnouncement>> {
  const { data, response } = await contentAnnouncementFindById({ ...session('contentAnnouncementFindById'), path: { namespace, id } })
    .catch(() => failed)
  const found = data && announcement(data)
  if (found) return { kind: 'found', data: found }
  return response?.status === 404 ? { kind: 'not-found' } : { kind: 'unavailable' }
}

const refusal = (status: number | undefined) =>
  status === 400 ? 'rejected'
    : status === 403 ? 'forbidden'
    : status === 404 ? 'not-found'
    : status === 409 ? 'conflict'
    : 'unavailable'

export async function writeAnnouncement({ namespace, mode, ...fields }: AnnouncementSave): Promise<ContentWriteResult<null>> {
  const body = {
    id: fields.id,
    title: fields.title.trim(),
    content: fields.content,
    style: fields.style,
    href: fields.href?.trim() || null,
    starts_at: fields.startsAt,
    ends_at: fields.endsAt,
  }
  const { response } = await (mode === 'create'
    ? contentAnnouncementCreate({ ...session('contentAnnouncementCreate'), path: { namespace }, body })
    : contentAnnouncementUpdate({ ...session('contentAnnouncementUpdate'), path: { namespace, id: fields.id }, body })
  ).catch(() => failed)
  return response?.ok ? { ok: true, data: null } : { ok: false, reason: refusal(response?.status) }
}

export async function removeAnnouncement(namespace: string, id: string): Promise<ContentWriteResult<null>> {
  const { response } = await contentAnnouncementDelete({ ...session('contentAnnouncementDelete'), path: { namespace, id } }).catch(() => failed)
  return response?.ok ? { ok: true, data: null } : { ok: false, reason: refusal(response?.status) }
}
