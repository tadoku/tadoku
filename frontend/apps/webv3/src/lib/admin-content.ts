import { queryOptions, useQueryClient } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { useState } from 'react'
import { adminKeys, adminOnly } from './admin-access'
import { formatDate } from './format'
import { settleMutation } from './mutation'
import type { Content, Read, Result } from './result'
import { perViewer } from './session'
import { z } from './zod'

/** The CMS's two kinds of documents: pages hold HTML, posts hold Markdown. */
export type ContentKind = 'pages' | 'posts'

/** Each kind's names, body format and where the public site shows the default namespace's documents. */
export const contentKinds = {
  pages: { label: 'Page', plural: 'Pages', body: 'html', publicPath: '/pages' },
  posts: { label: 'Post', plural: 'Posts', body: 'markdown', publicPath: '/blog/posts' },
} as const satisfies Record<ContentKind, { label: string; plural: string; body: 'html' | 'markdown'; publicPath: string }>

export const defaultNamespace = 'tadoku'
// A whole path segment of "." or ".." would navigate away from the namespace.
export const namespacePattern = /^(?!\.{1,2}$)[\p{L}\p{M}0-9._-]{1,50}$/u

/** Search parameters for a saved document's editor view: active tab, selected version and version history page. */
export const contentEditorSearch = z.object({
  tab: z.enum(['preview', 'versions']).optional().catch(undefined),
  version: z.coerce.number().int().min(1).optional().catch(undefined),
  versionsPage: z.coerce.number().int().min(1).optional().catch(undefined),
}).transform(search => (search.tab === 'versions'
  ? search
  : { ...search, version: undefined, versionsPage: undefined }))

/** Search parameters for a new document's editor view: only the narrow-screen preview tab. */
export const newContentEditorSearch = z.object({
  tab: z.enum(['preview']).optional().catch(undefined),
})

/** A document as its namespace's list shows it, without its body. */
export interface ContentSummary {
  id: string
  slug: string
  title: string
  /** ISO instant; null for a draft. */
  publishedAt: string | null
  createdAt: string
  updatedAt: string
}

export interface ContentItem extends ContentSummary {
  /** HTML for pages, Markdown for posts, as stored. */
  body: string
}

/** A namespace that holds documents of one kind, with how many, drafts and scheduled ones included. */
export interface ContentNamespace {
  namespace: string
  count: number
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
  items: ContentSummary[]
  total: number
  /** The server's time when it read the page, which its documents' statuses compare against. */
  readAt: number
}

/** A draft, a document whose publication is still ahead, or a published one. */
export type ContentStatus = 'draft' | 'scheduled' | 'published'

export const contentStatusLabels: Record<ContentStatus, string> = { draft: 'Draft', scheduled: 'Scheduled', published: 'Published' }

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
  /** An instant, `now` for the server's current time (Publish), or null for a draft. */
  publishedAt: string | 'now' | null
}

export type ContentWriteResult<T> = Result<T, 'rejected' | 'forbidden' | 'conflict' | 'not-found' | 'unavailable'>

const kind = z.enum(['pages', 'posts'])
const namespace = z.string().regex(namespacePattern)
const target = z.object({ kind, namespace, id: z.guid() })

const getServerNow = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(() => Date.now())

/**
 * The server's current time, for a loader's clock. A loader runs in the browser on client navigation, whose clock may
 * be set wrong; publication status and Save labels compare against this instead.
 */
export const serverNow = () => getServerNow()

const getContentNamespaces = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .inputValidator(z.object({ kind }))
  .handler(async ({ data }) => {
    const { readContentNamespaces } = await import('./admin-content.server')
    return readContentNamespaces(data.kind)
  })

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
    publishedAt: z.union([z.iso.datetime(), z.literal('now')]).nullable(),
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

/** Every read of one kind's documents in a namespace. */
const namespaceKey = (kind: ContentKind, namespace: string) => [...adminKeys.all, 'content', kind, namespace]

/** Every namespace that holds this kind of document. Outside `namespaceKey`, whose names a namespace could reuse. */
export const contentNamespacesQuery = (kind: ContentKind) => queryOptions({
  ...perViewer,
  queryKey: [...adminKeys.all, 'content-namespaces', kind],
  queryFn: (): Promise<Read<ContentNamespace[]>> => getContentNamespaces({ data: { kind } }),
  staleTime: 30_000,
  retry: false,
})

/** One page of a namespace's documents, drafts included, counted from 1. */
export const contentListQuery = (kind: ContentKind, namespace: string, page: number) => queryOptions({
  ...perViewer,
  queryKey: [...namespaceKey(kind, namespace), 'list', page],
  queryFn: (): Promise<Read<ContentPage>> => getContentList({ data: { kind, namespace, page } }),
  staleTime: 30_000,
  retry: false,
})

/** One document, drafts included; `not-found` when it doesn't exist in the namespace. */
export const contentItemQuery = (kind: ContentKind, namespace: string, id: string) => queryOptions({
  ...perViewer,
  queryKey: [...namespaceKey(kind, namespace), 'item', id],
  queryFn: (): Promise<Content<ContentItem>> => getContentItem({ data: { kind, namespace, id } }),
  staleTime: 30_000,
  retry: false,
})

/** A document's saved versions, oldest first. */
export const contentVersionsQuery = (kind: ContentKind, namespace: string, id: string) => queryOptions({
  ...perViewer,
  queryKey: [...namespaceKey(kind, namespace), 'versions', id],
  queryFn: (): Promise<Read<ContentVersion[]>> => getContentVersions({ data: { kind, namespace, id } }),
  staleTime: 30_000,
  retry: false,
})

export const contentVersionQuery = (kind: ContentKind, namespace: string, id: string, versionId: string) => queryOptions({
  ...perViewer,
  queryKey: [...namespaceKey(kind, namespace), 'version', id, versionId],
  queryFn: (): Promise<Read<ContentVersionDetail>> => getContentVersion({ data: { kind, namespace, id, versionId } }),
  staleTime: Infinity,
  retry: false,
})

/** Saves a document, then rereads that kind's namespaces and lists, the document and its versions. */
export function useSaveContent() {
  const queryClient = useQueryClient()
  return async (save: ContentSave): Promise<ContentWriteResult<ContentItem>> =>
    settleMutation(queryClient, saveContent({ data: save }), {
      refetch: [namespaceKey(save.kind, save.namespace), contentNamespacesQuery(save.kind).queryKey],
    })
}

export function useDeleteContent() {
  const queryClient = useQueryClient()
  return async (kind: ContentKind, namespace: string, id: string): Promise<ContentWriteResult<null>> =>
    settleMutation(queryClient, deleteContent({ data: { kind, namespace, id } }), {
      remove: [contentItemQuery(kind, namespace, id).queryKey],
      refetch: [[...namespaceKey(kind, namespace), 'list'], contentNamespacesQuery(kind).queryKey],
    })
}

/** The address of a namespace's list, a document's editor and a new document. */
export const contentHref = {
  list: (kind: ContentKind, namespace: string) => `/admin/${kind}/${namespace}`,
  item: (kind: ContentKind, namespace: string, id: string) => `/admin/${kind}/${namespace}/${id}`,
  create: (kind: ContentKind, namespace: string) => `/admin/${kind}/${namespace}/new`,
}

/** A slug made from a title: lowercase letters, digits and single hyphens. */
export const slugify = (title: string) => title.toLowerCase()
  .replace(/[^a-z0-9\s-]/g, '')
  .replace(/\s+/g, '-')
  .replace(/-+/g, '-')
  .replace(/^-|-$/g, '')

/** Formats a body with Prettier's HTML or Markdown printer at 80 columns. */
export async function formatBody(body: string, format: 'html' | 'markdown') {
  const { format: print } = await import('prettier/standalone')
  if (format === 'html') {
    const html = await import('prettier/plugins/html')
    return print(body, { parser: 'html', plugins: [html], tabWidth: 2, printWidth: 80 })
  }
  const markdown = await import('prettier/plugins/markdown')
  return print(body, { parser: 'markdown', plugins: [markdown], tabWidth: 2, proseWrap: 'always', printWidth: 80 })
}

/** An instant as a UTC day and time, such as `21 Sept 2026, 09:30 UTC`. */
export const formatInstant = (iso: string) => `${formatDate(iso.slice(0, 10))}, ${iso.slice(11, 16)} UTC`

/** A `datetime-local` value, read as UTC, from an ISO instant. */
export const toFieldTime = (iso: string | null | undefined) => iso ? iso.slice(0, 16) : ''

/**
 * The ISO instant a `datetime-local` value names, read as UTC: null when it is empty, undefined when it isn't a time
 * the API accepts, such as a five-digit year.
 */
export function fromFieldTime(value: string): string | null | undefined {
  if (!value) return null
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}$/.test(value)) return undefined
  const time = Date.parse(`${value}:00.000Z`)
  return Number.isNaN(time) ? undefined : new Date(time).toISOString()
}

/**
 * The loader's clock carried forward by monotonic elapsed time, so a browser clock set fast or slow never moves it and
 * a timer that fires late still reads the right time. Call the returned function in handlers and effects.
 */
export function useLoaderClock(loadedAt: number) {
  const [read] = useState(() => {
    const at = typeof performance === 'undefined' ? 0 : performance.now()
    return () => loadedAt + (performance.now() - at)
  })
  return read
}
