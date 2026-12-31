import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { createContext, useContext, useEffect, useRef, useState } from 'react'
import { adminKeys, adminOnly } from './admin-access'
import { namespacePattern, type ContentWriteResult } from './admin-content'
import { announcementsQuery } from './content'
import { settleMutation } from './mutation'
import type { Content, Read } from './result'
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
  /** The server's time at the read, which the list's windows compare against. */
  readAt: number
}

/** Showing now, still ahead, or over, at `now`. */
export type AnnouncementWindow = 'active' | 'scheduled' | 'ended'

export const announcementWindowLabels: Record<AnnouncementWindow, string> = { active: 'Active', scheduled: 'Scheduled', ended: 'Ended' }

export function announcementWindow({ startsAt, endsAt }: Pick<AdminAnnouncement, 'startsAt' | 'endsAt'>, now: number): AnnouncementWindow {
  if (Date.parse(startsAt) > now) return 'scheduled'
  return Date.parse(endsAt) > now ? 'active' : 'ended'
}

/** A fresh server read can advance the time shown after a suspended tab resumes. */
export function useAnnouncementClock(serverTime: number) {
  const [now, setNow] = useState(serverTime)
  if (serverTime > now) setNow(serverTime)
  const offsetRef = useRef(-Infinity)
  return { now, setNow, offsetRef }
}

export const WindowClock = createContext<ReturnType<typeof useAnnouncementClock> | null>(null)

/** The open announcement can be on a different page, so both the list and editor wake the shared clock. */
export function useWindowClock(announcements: AdminAnnouncement[]) {
  const clock = useContext(WindowClock)
  if (!clock) throw new Error('Announcement windows need a clock')
  const { now, offsetRef, setNow } = clock
  const boundaries = announcements.flatMap(item => [Date.parse(item.startsAt), Date.parse(item.endsAt)])
  const next = Math.min(...boundaries.filter(time => time > now))

  // oxlint-disable-next-line paper/no-effect -- Wake at the next saved start or end, even without input.
  useEffect(() => {
    // Keep elapsed time even when a delayed server response is newer than the last render.
    const at = performance.now()
    offsetRef.current = Math.max(offsetRef.current, now - at)
    if (!Number.isFinite(next)) return
    const delay = Math.min(next - (offsetRef.current + at), 2 ** 31 - 1)
    // oxlint-disable-next-line paper/no-effect -- Clear the timer when the saved window changes or the view unmounts.
    const timer = setTimeout(() => setNow(offsetRef.current + performance.now()), delay)
    return () => clearTimeout(timer)
  }, [next, now, offsetRef, setNow])
  return now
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

/** Every read of a namespace's announcements. */
const namespaceKey = (namespace: string) => [...adminKeys.all, 'announcements', namespace]

/** One page of a namespace's announcements, ended ones included, counted from 1. */
export const announcementListQuery = (namespace: string, page: number) => queryOptions({
  queryKey: [...namespaceKey(namespace), 'list', page],
  queryFn: (): Promise<Read<AnnouncementPage>> => getAnnouncements({ data: { namespace, page } }),
  staleTime: 30_000,
  retry: false,
})

export const announcementQuery = (namespace: string, id: string) => queryOptions({
  queryKey: [...namespaceKey(namespace), 'item', id],
  queryFn: (): Promise<Content<AdminAnnouncement>> => getAnnouncement({ data: { namespace, id } }),
  staleTime: 30_000,
  retry: false,
})

export function useSaveAnnouncement() {
  const queryClient = useQueryClient()
  // Members' banner list reads the same announcements.
  return async (save: AnnouncementSave): Promise<ContentWriteResult<null>> =>
    settleMutation(queryClient, saveAnnouncement({ data: save }), {
      refetch: [namespaceKey(save.namespace), announcementsQuery().queryKey],
    })
}

export function useDeleteAnnouncement() {
  const queryClient = useQueryClient()
  return async (namespace: string, id: string): Promise<ContentWriteResult<null>> =>
    settleMutation(queryClient, deleteAnnouncement({ data: { namespace, id } }), {
      remove: [announcementQuery(namespace, id).queryKey],
      refetch: [[...namespaceKey(namespace), 'list'], announcementsQuery().queryKey],
    })
}

export const announcementHref = {
  list: (namespace: string) => `/admin/announcements/${namespace}`,
  item: (namespace: string, id: string) => `/admin/announcements/${namespace}/${id}`,
  create: (namespace: string) => `/admin/announcements/${namespace}/new`,
}
