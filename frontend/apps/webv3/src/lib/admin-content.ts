import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { adminOnly } from './admin-access'
import type { Read } from './leaderboard'
import { formatDate } from './format'
import { z } from './zod'

/** The CMS's two kinds of documents: pages hold HTML, posts hold Markdown. */
export type ContentKind = 'pages' | 'posts'

export const contentKinds = {
  pages: { label: 'Page', plural: 'Pages', body: 'html' },
  posts: { label: 'Post', plural: 'Posts', body: 'markdown' },
} as const satisfies Record<ContentKind, { label: string; plural: string; body: 'html' | 'markdown' }>

export const defaultNamespace = 'tadoku'
export const namespacePattern = /^[a-z0-9-]+$/

export interface ContentItem {
  id: string
  slug: string
  title: string
  /** HTML for pages, Markdown for posts, as stored. */
  body: string
  /** ISO instant; null for a draft. */
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ContentVersion {
  id: string
  version: number
  title: string
  createdAt: string
}

export interface ContentVersionDetail extends ContentVersion {
  body: string
}

export interface ContentPage {
  items: ContentItem[]
  total: number
}

/** A draft, a document whose publication is still ahead, or a published one. */
export type ContentStatus = 'draft' | 'scheduled' | 'published'

export function contentStatus(publishedAt: string | null, now: number): ContentStatus {
  if (!publishedAt) return 'draft'
  return Date.parse(publishedAt) > now ? 'scheduled' : 'published'
}

export const contentPageSize = 20

/** Creating a document under a new ID, or replacing an existing one's fields. */
export type ContentSave = {
  kind: ContentKind
  namespace: string
  mode: 'create' | 'update'
  id: string
  slug: string
  title: string
  body: string
  publishedAt: string | null
}

export type ContentWriteResult<T> = { ok: true; data: T } | { ok: false; reason: 'rejected' | 'conflict' | 'not-found' | 'unavailable' }

const kind = z.enum(['pages', 'posts'])
const namespace = z.string().regex(namespacePattern)
const target = z.object({ kind, namespace, id: z.guid() })

const getContentList = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ kind, namespace, page: z.int().min(1) }))
  .handler(async ({ data }) => {
    const { readContentList } = await import('./admin-content.server')
    return readContentList(data.kind, data.namespace, data.page)
  })

const getContentItem = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(target)
  .handler(async ({ data }) => {
    const { readContentItem } = await import('./admin-content.server')
    return readContentItem(data.kind, data.namespace, data.id)
  })

const getContentVersions = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(target)
  .handler(async ({ data }) => {
    const { readContentVersions } = await import('./admin-content.server')
    return readContentVersions(data.kind, data.namespace, data.id)
  })

const getContentVersion = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(target.extend({ versionId: z.guid() }))
  .handler(async ({ data }) => {
    const { readContentVersion } = await import('./admin-content.server')
    return readContentVersion(data.kind, data.namespace, data.id, data.versionId)
  })

const saveContent = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(z.object({
    kind,
    namespace,
    mode: z.enum(['create', 'update']),
    id: z.guid(),
    slug: z.string().trim().min(1),
    title: z.string().trim().min(1),
    body: z.string().refine(body => body.trim() !== ''),
    publishedAt: z.iso.datetime().nullable(),
  }))
  .handler(async ({ data }) => {
    const { writeContent } = await import('./admin-content.server')
    return writeContent(data)
  })

const deleteContent = createServerFn({ method: 'POST' })
  .middleware([adminOnly])
  .inputValidator(target)
  .handler(async ({ data }) => {
    const { removeContent } = await import('./admin-content.server')
    return removeContent(data.kind, data.namespace, data.id)
  })

/** One page of a namespace's documents, drafts included, counted from 1. */
export const contentListQuery = (kind: ContentKind, namespace: string, page: number) => queryOptions({
  queryKey: ['admin', 'content', kind, namespace, 'list', page],
  queryFn: (): Promise<Read<ContentPage>> => getContentList({ data: { kind, namespace, page } }),
  staleTime: 30_000,
  retry: false,
})

/** One document, drafts included; `not-found` when it doesn't exist in the namespace. */
export const contentItemQuery = (kind: ContentKind, namespace: string, id: string) => queryOptions({
  queryKey: ['admin', 'content', kind, namespace, 'item', id],
  queryFn: (): Promise<ContentRead<ContentItem>> => getContentItem({ data: { kind, namespace, id } }),
  staleTime: 30_000,
  retry: false,
})

/** A document's saved versions, oldest first. */
export const contentVersionsQuery = (kind: ContentKind, namespace: string, id: string) => queryOptions({
  queryKey: ['admin', 'content', kind, namespace, 'versions', id],
  queryFn: (): Promise<Read<ContentVersion[]>> => getContentVersions({ data: { kind, namespace, id } }),
  staleTime: 30_000,
  retry: false,
})

export const contentVersionQuery = (kind: ContentKind, namespace: string, id: string, versionId: string) => queryOptions({
  queryKey: ['admin', 'content', kind, namespace, 'version', id, versionId],
  queryFn: (): Promise<Read<ContentVersionDetail>> => getContentVersion({ data: { kind, namespace, id, versionId } }),
  staleTime: Infinity,
  retry: false,
})

export type ContentRead<T> = { kind: 'found'; data: T } | { kind: 'not-found' } | { kind: 'unavailable' }

/** Saves a document, then rereads that kind's lists, the document and its versions. */
export function useSaveContent() {
  const queryClient = useQueryClient()
  return async (save: ContentSave): Promise<ContentWriteResult<ContentItem>> => {
    const result = await saveContent({ data: save })
      .catch((): ContentWriteResult<ContentItem> => ({ ok: false, reason: 'unavailable' }))
    if (result.ok) await queryClient.invalidateQueries({ queryKey: ['admin', 'content', save.kind, save.namespace] })
    return result
  }
}

export function useDeleteContent() {
  const queryClient = useQueryClient()
  return async (kind: ContentKind, namespace: string, id: string): Promise<ContentWriteResult<null>> => {
    const result = await deleteContent({ data: { kind, namespace, id } })
      .catch((): ContentWriteResult<null> => ({ ok: false, reason: 'unavailable' }))
    if (result.ok) {
      queryClient.removeQueries({ queryKey: contentItemQuery(kind, namespace, id).queryKey })
      await queryClient.invalidateQueries({ queryKey: ['admin', 'content', kind, namespace, 'list'] })
    }
    return result
  }
}

/** The address of a namespace's list, a document's preview, its editor and a new document. */
export const contentHref = {
  list: (kind: ContentKind, namespace: string) => `/admin/${kind}/${namespace}`,
  item: (kind: ContentKind, namespace: string, id: string) => `/admin/${kind}/${namespace}/${id}`,
  edit: (kind: ContentKind, namespace: string, id: string) => `/admin/${kind}/${namespace}/${id}/edit`,
  create: (kind: ContentKind, namespace: string) => `/admin/${kind}/${namespace}/new`,
}

/** An instant as a UTC day and time, such as `21 Sept 2026, 09:30 UTC`. */
export const formatInstant = (iso: string) => `${formatDate(iso.slice(0, 10))}, ${iso.slice(11, 16)} UTC`
