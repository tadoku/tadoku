import { queryOptions } from '@tanstack/react-query'
import { createServerFn } from '@tanstack/react-start'
import { z } from './zod'
import type { FlashVariant } from 'paper-ui'
import type { Content, Read } from './result'

declare const sanitized: unique symbol
/** HTML after DOMPurify's default sanitization on the server; the only HTML Webv3 renders from the API. */
export type SanitizedHtml = string & { readonly [sanitized]: true }

export interface CmsPage { title: string; html: SanitizedHtml }

export interface BlogPost { slug: string; title: string; content: string; publishedAt: string }

export interface BlogPage { posts: BlogPost[]; total: number; leadExcerpt: string }

/** A site-wide notice from the CMS. `html` is its rendered Markdown; `href` is where to learn more, if anywhere. */
export interface Announcement { id: string; html: SanitizedHtml; tone: FlashVariant; href?: string }

export const blogPageSize = 10

export const blogHref = {
  list: (page = 1) => `/blog/${page}`,
  post: (slug: string) => `/blog/posts/${encodeURIComponent(slug)}`,
}

const slug = z.string().min(1)

const getPage = createServerFn({ method: 'GET' })
  .inputValidator(slug)
  .handler(async ({ data }) => {
    const { readPage } = await import('./content.server')
    return readPage(data)
  })

const getPost = createServerFn({ method: 'GET' })
  .inputValidator(slug)
  .handler(async ({ data }) => {
    const { readPost } = await import('./content.server')
    return readPost(data)
  })

const getPosts = createServerFn({ method: 'GET' })
  .inputValidator(z.int().min(1))
  .handler(async ({ data }) => {
    const { readPosts } = await import('./content.server')
    return readPosts(data)
  })

export const pageQuery = (slug: string) => queryOptions({
  queryKey: ['content-page', slug],
  queryFn: (): Promise<Content<CmsPage>> => getPage({ data: slug }),
  staleTime: 30_000,
  retry: false,
})

export const postQuery = (slug: string) => queryOptions({
  queryKey: ['content-post', slug],
  queryFn: (): Promise<Content<BlogPost>> => getPost({ data: slug }),
  staleTime: 30_000,
  retry: false,
})

/** One page of published posts, newest first, counted from 1. */
export const postsQuery = (page: number) => queryOptions({
  queryKey: ['content-posts', page],
  queryFn: (): Promise<Read<BlogPage>> => getPosts({ data: page }),
  staleTime: 30_000,
  retry: false,
})

const getAnnouncements = createServerFn({ method: 'GET' }).handler(async () => {
  const { readAnnouncements } = await import('./content.server')
  return readAnnouncements()
})

/**
 * Read while the server renders, which waits for it only briefly, so a slow content API barely delays a page. An
 * unavailable list keeps the one already read, so an announcement on screen stays; a first read then shows none.
 */
export const announcementsQuery = () => queryOptions({
  queryKey: ['content-announcements'],
  queryFn: async ({ client, queryKey }): Promise<Announcement[]> =>
    await getAnnouncements() ?? client.getQueryData<Announcement[]>(queryKey) ?? [],
  staleTime: 60_000,
  retry: false,
})

/**
 * Where Learn more may lead: an HTTPS page, or a path on this site. The API also accepts plain HTTP; anything else,
 * such as `//host` or a script URL, has no link.
 */
export function learnMoreHref(href: string | undefined) {
  if (!href) return undefined
  if (href.startsWith('/')) return href.startsWith('//') || href.startsWith('/\\') ? undefined : href
  try {
    const url = new URL(href)
    return url.protocol === 'https:' && url.hostname && !url.username && !url.password ? href : undefined
  } catch {
    return undefined
  }
}
