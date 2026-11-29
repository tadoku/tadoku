import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { adminOnly } from './admin-access'
import { namespacePattern, type ContentRead, type ContentWriteResult } from './admin-content'
import type { Read } from './leaderboard'
import { announcementsQuery } from './content'
import { z } from './zod'

export const announcementStyles = ['info', 'success', 'warning', 'error'] as const
export type AnnouncementStyle = (typeof announcementStyles)[number]

export interface AdminAnnouncement {
  id: string
  /** The administrators' name for it; members see only the content. */
  title: string
  /** Markdown. */
  content: string
  style: AnnouncementStyle
  href: string | null
  /** ISO instants; members see it from `startsAt` until `endsAt`. */
  startsAt: string
  endsAt: string
}

export interface AnnouncementPage {
  announcements: AdminAnnouncement[]
  total: number
}

/** Showing now, still ahead, or over, at `now`. */
export type AnnouncementWindow = 'active' | 'scheduled' | 'ended'

export function announcementWindow({ startsAt, endsAt }: Pick<AdminAnnouncement, 'startsAt' | 'endsAt'>, now: number): AnnouncementWindow {
  if (Date.parse(startsAt) > now) return 'scheduled'
  return Date.parse(endsAt) > now ? 'active' : 'ended'
}

export const announcementPageSize = 20

export type AnnouncementSave = AdminAnnouncement & { namespace: string; mode: 'create' | 'update' }

const namespace = z.string().regex(namespacePattern)

const getAnnouncements = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ namespace, page: z.int().min(1) }))
  .handler(async ({ data }) => {
    const { readAnnouncementList } = await import('./admin-announcements.server')
    return readAnnouncementList(data.namespace, data.page)
  })

const getAnnouncement = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ namespace, id: z.guid() }))
  .handler(async ({ data }) => {
    const { readAnnouncement } = await import('./admin-announcements.server')
    return readAnnouncement(data.namespace, data.id)
  })

const saveAnnouncement = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(z.object({
    namespace,
    mode: z.enum(['create', 'update']),
    id: z.guid(),
    title: z.string().trim().min(1),
    content: z.string().refine(content => content.trim() !== ''),
    style: z.enum(announcementStyles),
    href: z.string().trim().min(1).nullable(),
    startsAt: z.iso.datetime(),
    endsAt: z.iso.datetime(),
  }).refine(save => Date.parse(save.endsAt) > Date.parse(save.startsAt)))
  .handler(async ({ data }) => {
    const { writeAnnouncement } = await import('./admin-announcements.server')
    return writeAnnouncement(data)
  })

const deleteAnnouncement = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(z.object({ namespace, id: z.guid() }))
  .handler(async ({ data }) => {
    const { removeAnnouncement } = await import('./admin-announcements.server')
    return removeAnnouncement(data.namespace, data.id)
  })

/** One page of a namespace's announcements, ended ones included, counted from 1. */
export const announcementListQuery = (namespace: string, page: number) => queryOptions({
  queryKey: ['admin', 'announcements', namespace, 'list', page],
  queryFn: (): Promise<Read<AnnouncementPage>> => getAnnouncements({ data: { namespace, page } }),
  staleTime: 30_000,
  retry: false,
})

export const announcementQuery = (namespace: string, id: string) => queryOptions({
  queryKey: ['admin', 'announcements', namespace, 'item', id],
  queryFn: (): Promise<ContentRead<AdminAnnouncement>> => getAnnouncement({ data: { namespace, id } }),
  staleTime: 30_000,
  retry: false,
})

export function useSaveAnnouncement() {
  const queryClient = useQueryClient()
  return async (save: AnnouncementSave): Promise<ContentWriteResult<null>> => {
    const result = await saveAnnouncement({ data: save })
      .catch((): ContentWriteResult<null> => ({ ok: false, reason: 'unavailable' }))
    if (result.ok) {
      await queryClient.invalidateQueries({ queryKey: ['admin', 'announcements', save.namespace] })
      // Members' banner list reads the same announcements.
      await queryClient.invalidateQueries({ queryKey: announcementsQuery().queryKey })
    }
    return result
  }
}

export function useDeleteAnnouncement() {
  const queryClient = useQueryClient()
  return async (namespace: string, id: string): Promise<ContentWriteResult<null>> => {
    const result = await deleteAnnouncement({ data: { namespace, id } })
      .catch((): ContentWriteResult<null> => ({ ok: false, reason: 'unavailable' }))
    if (result.ok) {
      queryClient.removeQueries({ queryKey: announcementQuery(namespace, id).queryKey })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'announcements', namespace, 'list'] })
      await queryClient.invalidateQueries({ queryKey: announcementsQuery().queryKey })
    }
    return result
  }
}

export const announcementHref = {
  list: (namespace: string) => `/admin/announcements/${namespace}`,
  edit: (namespace: string, id: string) => `/admin/announcements/${namespace}/${id}/edit`,
  create: (namespace: string) => `/admin/announcements/${namespace}/new`,
}
