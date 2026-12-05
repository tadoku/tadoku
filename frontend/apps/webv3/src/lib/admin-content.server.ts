import {
  contentPageCreate,
  contentPageDelete,
  contentPageFindBySlug,
  contentPageList,
  contentPageNamespaceList,
  contentPageUpdate,
  contentPageVersionGet,
  contentPageVersionList,
  contentPostCreate,
  contentPostDelete,
  contentPostFindBySlug,
  contentPostList,
  contentPostNamespaceList,
  contentPostUpdate,
  contentPostVersionGet,
  contentPostVersionList,
  type ContentPage as ApiPage,
  type ContentPost as ApiPost,
} from 'api-client'
import type {
  ContentItem,
  ContentKind,
  ContentNamespace,
  ContentPage,
  ContentSave,
  ContentSummary,
  ContentVersion,
  ContentVersionDetail,
  ContentWriteResult,
} from './admin-content'
import { contentPageSize } from './admin-content'
import type { Content, Read } from './result'
import { sessionCookie, sessionRequest } from './session.server'

const unanswered = { item: undefined, status: undefined }
const session = <Operation extends Parameters<typeof sessionRequest>[0]>(operation: Operation) =>
  sessionRequest(operation, sessionCookie())

function summary(record: ApiPage | ApiPost): ContentSummary | undefined {
  if (!record.id) return undefined
  return {
    id: record.id,
    slug: record.slug,
    title: record.title,
    publishedAt: record.published_at ?? null,
    createdAt: record.created_at ?? '',
    updatedAt: record.updated_at ?? '',
  }
}

function item(record: ApiPage | ApiPost, body: string | undefined): ContentItem | undefined {
  const found = summary(record)
  return found && { ...found, body: body ?? '' }
}

const writtenFields = (save: ContentSave) => ({
  slug: save.slug.trim().toLowerCase(),
  title: save.title.trim(),
  // The API reads a missing and a null publish time alike, as a draft.
  // Publish takes the server's time, which a browser clock set fast would otherwise push into the future.
  ...(save.publishedAt ? { published_at: save.publishedAt === 'now' ? new Date().toISOString() : save.publishedAt } : {}),
})

/** The generated operations behind each kind, mapped onto content items. Lookups by ID go through the slug route. */
const api = {
  pages: {
    namespaces: () => contentPageNamespaceList(session('contentPageNamespaceList')).then(({ data }) => data?.namespaces),
    list: (namespace: string, page: number) => contentPageList({
      ...session('contentPageList'),
      path: { namespace },
      query: { page_size: contentPageSize, page: page - 1, include_drafts: true },
    }).then(({ data }) => data && { items: data.pages.map(summary), total: data.total_size }),
    find: (namespace: string, id: string) => contentPageFindBySlug({ ...session('contentPageFindBySlug'), path: { namespace, slug: id } })
      .then(({ data, response }) => ({ item: data && item(data, data.html), status: response?.status })),
    create: (save: ContentSave) => contentPageCreate({
      ...session('contentPageCreate'),
      path: { namespace: save.namespace },
      body: { ...writtenFields(save), id: save.id, html: save.body },
    }).then(({ data, response }) => ({ item: data && item(data, data.html), status: response?.status })),
    update: (save: ContentSave) => contentPageUpdate({
      ...session('contentPageUpdate'),
      path: { namespace: save.namespace, slug: save.id },
      body: { ...writtenFields(save), html: save.body },
    }).then(({ data, response }) => ({ item: data && item(data, data.html), status: response?.status })),
    remove: (namespace: string, id: string) => contentPageDelete({ ...session('contentPageDelete'), path: { namespace, slug: id } })
      .then(({ response }) => response?.status),
    versions: (namespace: string, id: string) => contentPageVersionList({ ...session('contentPageVersionList'), path: { namespace, id } })
      .then(({ data }) => data?.versions),
    version: (namespace: string, id: string, contentId: string) => contentPageVersionGet({
      ...session('contentPageVersionGet'),
      path: { namespace, id, contentId },
    }).then(({ data }) => data && { ...data, body: data.html ?? '' }),
  },
  posts: {
    namespaces: () => contentPostNamespaceList(session('contentPostNamespaceList')).then(({ data }) => data?.namespaces),
    list: (namespace: string, page: number) => contentPostList({
      ...session('contentPostList'),
      path: { namespace },
      query: { page_size: contentPageSize, page: page - 1, include_drafts: true },
    }).then(({ data }) => data && { items: data.posts.map(summary), total: data.total_size }),
    find: (namespace: string, id: string) => contentPostFindBySlug({ ...session('contentPostFindBySlug'), path: { namespace, slug: id } })
      .then(({ data, response }) => ({ item: data && item(data, data.content), status: response?.status })),
    create: (save: ContentSave) => contentPostCreate({
      ...session('contentPostCreate'),
      path: { namespace: save.namespace },
      body: { ...writtenFields(save), id: save.id, content: save.body },
    }).then(({ data, response }) => ({ item: data && item(data, data.content), status: response?.status })),
    update: (save: ContentSave) => contentPostUpdate({
      ...session('contentPostUpdate'),
      path: { namespace: save.namespace, slug: save.id },
      body: { ...writtenFields(save), content: save.body },
    }).then(({ data, response }) => ({ item: data && item(data, data.content), status: response?.status })),
    remove: (namespace: string, id: string) => contentPostDelete({ ...session('contentPostDelete'), path: { namespace, slug: id } })
      .then(({ response }) => response?.status),
    versions: (namespace: string, id: string) => contentPostVersionList({ ...session('contentPostVersionList'), path: { namespace, id } })
      .then(({ data }) => data?.versions),
    version: (namespace: string, id: string, contentId: string) => contentPostVersionGet({
      ...session('contentPostVersionGet'),
      path: { namespace, id, contentId },
    }).then(({ data }) => data && { ...data, body: data.content ?? '' }),
  },
} satisfies Record<ContentKind, unknown>

export async function readContentNamespaces(kind: ContentKind): Promise<Read<ContentNamespace[]>> {
  const namespaces = await api[kind].namespaces().catch(() => undefined)
  return namespaces ? { ok: true, data: namespaces } : { ok: false }
}

export async function readContentList(kind: ContentKind, namespace: string, page: number): Promise<Read<ContentPage>> {
  const data = await api[kind].list(namespace, page).catch(() => undefined)
  if (!data) return { ok: false }
  const items = data.items.filter(each => each !== undefined)
  return { ok: true, data: { items, total: data.total, readAt: Date.now() } }
}

export async function readContentItem(kind: ContentKind, namespace: string, id: string): Promise<Content<ContentItem>> {
  const { item: found, status } = await api[kind].find(namespace, id).catch(() => unanswered)
  if (found) return { kind: 'found', data: found }
  return status === 404 ? { kind: 'not-found' } : { kind: 'unavailable' }
}

export async function readContentVersions(kind: ContentKind, namespace: string, id: string): Promise<Read<ContentVersion[]>> {
  const versions = await api[kind].versions(namespace, id).catch(() => undefined)
  if (!versions) return { ok: false }
  return { ok: true, data: versions.map(({ id, version, title, created_at }) => ({ id, version, title, createdAt: created_at })) }
}

export async function readContentVersion(
  kind: ContentKind,
  namespace: string,
  id: string,
  versionId: string,
): Promise<Read<ContentVersionDetail>> {
  const version = await api[kind].version(namespace, id, versionId).catch(() => undefined)
  if (!version) return { ok: false }
  return { ok: true, data: { id: version.id, version: version.version, title: version.title, createdAt: version.created_at, body: version.body } }
}

const refusal = (status: number | undefined) =>
  status === 400 ? 'rejected'
    : status === 403 ? 'forbidden'
    : status === 404 ? 'not-found'
    : status === 409 ? 'conflict'
    : 'unavailable'

export async function writeContent(save: ContentSave): Promise<ContentWriteResult<ContentItem>> {
  const { item: saved, status } = await (save.mode === 'create' ? api[save.kind].create(save) : api[save.kind].update(save))
    .catch(() => unanswered)
  return saved ? { ok: true, data: saved } : { ok: false, reason: refusal(status) }
}

export async function removeContent(kind: ContentKind, namespace: string, id: string): Promise<ContentWriteResult<null>> {
  const status = await api[kind].remove(namespace, id).catch(() => undefined)
  return status !== undefined && status >= 200 && status < 300 ? { ok: true, data: null } : { ok: false, reason: refusal(status) }
}
