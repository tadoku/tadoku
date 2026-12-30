import {
  contentAnnouncementListActive,
  contentPageFindBySlug,
  contentPostFindBySlug,
  contentPostList,
  type ContentPost,
} from 'api-client'
import createDOMPurify from 'dompurify'
import { JSDOM } from 'jsdom'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import Markdown from '../components/Markdown'
import type { Announcement, BlogPage, BlogPost, CmsPage, SanitizedHtml } from './content'
import { blogPageSize } from './content'
import type { Content, Read } from './result'
import { publicReadRequest } from './session.server'

const namespace = 'tadoku'

// Page HTML is sanitized with DOMPurify's defaults before rendering, as legacy pages were, so existing CMS HTML renders unchanged.
const purify = createDOMPurify(new JSDOM('').window)

/**
 * Content is public, so reads carry no session. A missing or unpublished slug is 404; an ID-shaped slug the API
 * reserves for administrators is refused, which is no published item for a visitor either.
 */
async function find<T, R>(request: Promise<{ data?: T; response?: Response }>, parse: (data: T) => R | undefined): Promise<Content<R>> {
  const answer = await request
  if (answer?.response && [401, 403, 404].includes(answer.response.status)) return { kind: 'not-found' }

  const data = answer?.data === undefined ? undefined : parse(answer.data)
  return data === undefined ? { kind: 'unavailable' } : { kind: 'found', data }
}

/** Posts need their publish time; request bodies share the schema, so it is optional there. */
function post({ slug, title, content, published_at: publishedAt }: ContentPost): BlogPost | undefined {
  return publishedAt ? { slug, title, content, publishedAt } : undefined
}

export function readPage(slug: string): Promise<Content<CmsPage>> {
  return find(
    contentPageFindBySlug({ ...publicReadRequest('contentPageFindBySlug'), path: { namespace, slug } }),
    page => page.html === undefined ? undefined : { title: page.title, html: purify.sanitize(page.html) as SanitizedHtml },
  )
}

export function readPost(slug: string): Promise<Content<BlogPost>> {
  return find(contentPostFindBySlug({ ...publicReadRequest('contentPostFindBySlug'), path: { namespace, slug } }), post)
}

export async function readPosts(page: number): Promise<Read<BlogPage>> {
  const { data } = await contentPostList({
    ...publicReadRequest('contentPostList'),
    path: { namespace },
    query: { page_size: blogPageSize, page: page - 1 },
  }).catch(() => ({ data: undefined }))
  if (!data) return { ok: false }

  const posts = data.posts.map(post)
  if (!posts.every((item): item is BlogPost => item !== undefined)) return { ok: false }
  const leadExcerpt = page === 1 && posts[0] ? excerpt(posts[0].content, 500) : ''
  return { ok: true, data: { posts, total: data.total_size, leadExcerpt } }
}

/** Read the article’s text without images or code blocks, keeping inline code and punctuation. */
function excerpt(markdown: string, maxLength: number): string {
  const html = renderToStaticMarkup(createElement(Markdown, { children: markdown }))
  const article = purify.sanitize(html, { RETURN_DOM_FRAGMENT: true })
  for (const element of article.querySelectorAll('img, pre, br')) element.replaceWith(' ')
  for (const cell of article.querySelectorAll('th, td')) cell.append(' ')
  const text = article.textContent.replace(/\s+/g, ' ').trim()
  if (text.length <= maxLength) return text
  return text.slice(0, maxLength).replace(/\s\S*$/, '') + '…'
}

/** Every page waits for the announcements, so a list slower than this counts as unavailable. */
const announcementsWithinMs = 1_000

/** The announcements running now, or null when the list is unavailable. */
export async function readAnnouncements(): Promise<Announcement[] | null> {
  const { data } = await contentAnnouncementListActive({ ...publicReadRequest('contentAnnouncementListActive', announcementsWithinMs), path: { namespace } })
    .catch(() => ({ data: undefined }))
  if (!data) return null
  return (data.announcements ?? []).flatMap(({ id, content, style, href }) =>
    id ? [{ id, html: announcementHtml(content), tone: tones[style], href: href || undefined }] : [])
}

/** An announcement's Markdown, sanitized by its renderer as post Markdown is. */
const announcementHtml = (content: string) =>
  purify.sanitize(renderToStaticMarkup(createElement(Markdown, { children: content }))) as SanitizedHtml

const tones = { info: 'information', success: 'success', warning: 'warning', error: 'danger' } as const
