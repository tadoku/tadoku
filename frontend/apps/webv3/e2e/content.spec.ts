import { randomUUID } from 'node:crypto'
import { captureFullPage } from './capture'
import type { APIRequestContext, BrowserContext, Page } from '@playwright/test'
import { admin, api, expect, hydrated, test, webv3 } from './logging-fixtures'
import { openBlogWithAnnouncement } from './public-announcements'

interface Post { slug: string; title: string; content: string; published_at: string }
interface Posts { posts: Post[]; total_size: number }

const pageSize = 10
const seededPage = 'dev-welcome'
// Stays in the admin's branch tenant and is reused by later runs; it keeps one element of each kind DOMPurify removes.
const hostilePage = {
  slug: 'webv3-e2e-sanitized',
  title: 'Webv3 sanitized page',
  html: '<p id="kept">Kept <strong>bold</strong> and <a href="/blog/1">a link</a>.</p>'
    + '<img src="data:," alt="" onerror="window.__xss=1"><script>window.__xss=2</script>'
    + '<a id="unsafe" href="javascript:window.__xss=3">unsafe</a>',
}

async function apiJson<T>(request: APIRequestContext, path: string): Promise<T> {
  const response = await request.get(`${api}${path}`)
  expect(response.ok(), `${path} answered ${response.status()}`).toBeTruthy()
  return response.json() as Promise<T>
}

const posts = (request: APIRequestContext, page = 1) =>
  apiJson<Posts>(request, `/content/posts/tadoku?page_size=${pageSize}&page=${page - 1}`)

/** The text a reader sees in HTML, parsed inertly in the page without scripts or styles. */
const visibleText = (page: Page, html: string) => page.evaluate(source => {
  const template = document.createElement('template')
  template.innerHTML = source
  template.content.querySelectorAll('script, style').forEach(element => element.remove())
  return (template.content.textContent ?? '').replace(/\s+/g, ' ').trim()
}, html)

/** An article's body: its only direct `div`, beside the page header. */
const prose = (page: Page) => page.getByRole('article').locator(':scope > div')

async function expectSanitized(page: Page) {
  await expect(prose(page).locator('script, [onerror], a[href^="javascript:"]')).toHaveCount(0)
  expect(await page.evaluate(() => (window as { __xss?: number }).__xss)).toBeUndefined()
}

async function expectContained(page: Page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true)
}

const olderPosts = (page: Page) => page.getByRole('region', { name: 'Older posts', exact: true })

/** One page of the blog: page 1 leads with the newest post, the rest are listed with their titles. */
async function expectBlogPage(page: Page, data: Posts, number: number) {
  const listed = number === 1 ? data.posts.slice(1) : data.posts
  await expect(page.getByRole('region', { name: data.posts[0].title, exact: true })).toHaveCount(number === 1 ? 1 : 0)
  await expect(olderPosts(page).getByRole('link')).toHaveText(listed.map(post => post.title))
  await expect(page.getByRole('navigation', { name: 'Blog pages' })).toHaveCount(data.total_size > pageSize ? 1 : 0)
}

/** Gives the admin's branch tenant more than one page of published posts, a draft post and page, and the hostile page. */
async function ensureContent(context: BrowserContext) {
  const created = (response: { status(): number }) => [201, 409].includes(response.status())
  const { total_size: total } = await posts(context.request)
  const run = Date.now()
  for (let index = total; index <= pageSize; index++) {
    const response = await context.request.post(`${api}/content/posts/tadoku`, {
      data: {
        slug: `webv3-e2e-${run}-${index}`,
        title: `Webv3 blog check ${index + 1}`,
        content: `## Check ${index + 1}\n\nCreated by the **Webv3** content journey.`,
        published_at: new Date(Date.now() - 60_000).toISOString(),
      },
    })
    expect(response.status(), 'post creation').toBe(201)
  }
  const draftPost = await context.request.post(`${api}/content/posts/tadoku`, {
    data: { slug: 'webv3-e2e-draft-post', title: 'Webv3 draft post', content: 'Not published.' },
  })
  const draftPage = await context.request.post(`${api}/content/pages/tadoku`, {
    data: { slug: 'webv3-e2e-draft-page', title: 'Webv3 draft page', html: '<p>Not published.</p>' },
  })
  const hostile = await context.request.post(`${api}/content/pages/tadoku`, {
    data: { ...hostilePage, published_at: new Date(Date.now() - 60_000).toISOString() },
  })
  const imagePage = await context.request.post(`${api}/content/pages/tadoku`, {
    data: { ...imagesPage, published_at: new Date(Date.now() - 60_000).toISOString() },
  })
  const imagePost = await context.request.post(`${api}/content/posts/tadoku`, {
    data: { ...imagesPost, published_at: new Date(Date.now() - 60_000).toISOString() },
  })
  const body = await context.request.post(`${api}/content/posts/tadoku`, {
    data: { ...bodyPost, published_at: new Date(Date.now() - 60_000).toISOString() },
  })
  expect([draftPost, draftPage, hostile, imagePage, imagePost, body].map(created)).toEqual([true, true, true, true, true, true])
}

// Reused by later runs, like the sanitized page: one CMS image with its size and one Markdown image without.
const imagesPage = {
  slug: 'webv3-e2e-images',
  title: 'Webv3 image page',
  html: '<p><img src="/webv3-e2e/cms.png" alt="CMS image" width="320" height="180"></p>',
}
const imagesPost = { slug: 'webv3-e2e-image-post', title: 'Webv3 image post', content: '![Markdown image](/webv3-e2e/markdown.png)' }
const bodyPost = {
  slug: 'webv3-e2e-post-body',
  title: 'Webv3 post body',
  content: '## Reading notes\n\nThe first paragraph of the post.\n\n- First point\n- Second point',
}

test.beforeEach(() => {
  test.skip(!webv3 || !api, 'Set WEBV3_BASE_URL and TADOKU_API_URL')
})

test('the manual and its navigation are server-rendered and fit a phone', async ({ browser }, testInfo) => {
  const context = await browser.newContext({ javaScriptEnabled: false })
  const page = await context.newPage()
  const response = await page.goto('/pages/manual')
  expect(response?.status()).toBe(200)

  await expect(page).toHaveTitle('Guide · Tadoku')
  await expect(page.getByText('こころ', { exact: true })).toHaveAttribute('lang', 'ja')
  await expect(page.getByRole('heading', { level: 1 })).toHaveText('Guide')
  await expect(page.getByRole('heading', { level: 2, name: 'Signing up for a contest' })).toBeVisible()
  for (const activity of ['Reading', 'Writing', 'Listening', 'Speaking', 'Study']) {
    await expect(page.getByRole('region', { name: activity }).getByRole('table')).toBeVisible()
  }
  await expect(page.getByRole('region', { name: 'Reading' }).getByRole('row', { name: /^Japanese/ })).toHaveText(/Japanese\s*1\s*1\.6\s*0\.2\s*0\.05\s*0\.0025/)

  const header = page.getByRole('banner')
  const main = header.getByRole('navigation', { name: 'Main navigation' })
  // The main navigation's links, the guide included.
  for (const [name, href] of [
    ['Home', '/'],
    ['Leaderboard', '/leaderboard/latest/1'],
    ['Contests', '/contests/official/1'],
    ['Blog', '/blog/1'],
    ['Guide', '/pages/manual'],
  ]) {
    await expect(main.getByRole('link', { name, exact: true }).first()).toHaveAttribute('href', href)
  }
  const footer = page.getByRole('navigation', { name: 'Footer' })
  const community = page.getByRole('contentinfo').getByRole('list', { name: 'Community' })
  // The footer destinations, in order, with the community links beside them.
  await expect(footer.getByRole('link')).toHaveText([
    'About Tadoku', 'Guide', 'Rules', 'Questions & help', 'Privacy', 'Contact',
  ])
  await expect(community.getByRole('link')).toHaveCount(3)
  for (const [name, href] of [
    ['About Tadoku', '/pages/about'],
    ['Guide', '/pages/manual'],
    ['Rules', '/pages/rules'],
    ['Questions & help', '/pages/faq'],
    ['Privacy', '/pages/privacy'],
    ['Contact', '/pages/contact'],
  ]) {
    await expect(footer.getByRole('link', { name, exact: true })).toHaveAttribute('href', href)
  }
  for (const [name, href] of [
    ['Discord', 'https://discord.gg/AsC9vZs2Ex'],
    ['GitHub', 'https://github.com/tadoku'],
    ['Twitter', 'https://twitter.com/tadoku_app'],
  ]) {
    await expect(community.getByRole('link', { name, exact: true })).toHaveAttribute('href', href)
  }
  // The credit links the design system it was designed in and its author.
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'designed', exact: true })).toHaveAttribute('href', 'https://ui.tadoku.app')
  await expect(page.getByRole('contentinfo').getByRole('link', { name: 'antonve', exact: true })).toHaveAttribute('href', 'https://antonve.be')
  await captureFullPage(page, testInfo.outputPath('manual-1280.png'))

  await page.setViewportSize({ width: 390, height: 900 })
  await expectContained(page)
  await captureFullPage(page, testInfo.outputPath('manual-390.png'))
  await context.close()
})

test('a Guide section jump clears the sticky header and collapsed menu on a tablet', async ({ page }) => {
  await page.setViewportSize({ width: 768, height: 1024 })
  await page.goto('/pages/manual')
  await hydrated(page)

  const menu = page.getByRole('article').locator('details')
  await menu.getByText('On this page').click()
  await menu.getByRole('link', { name: 'Reading units' }).click()
  await expect(menu).toHaveJSProperty('open', false)
  await expect(menu).toBeInViewport()

  const heading = page.getByRole('heading', { name: 'Reading', exact: true })
  await expect(heading).toBeInViewport({ ratio: 1 })
  const headerBottom = await page.getByRole('banner').evaluate(header => header.getBoundingClientRect().bottom)
  const menuBottom = await menu.evaluate(element => element.getBoundingClientRect().bottom)
  expect((await heading.boundingBox())!.y).toBeGreaterThanOrEqual(Math.max(headerBottom, menuBottom))
})

test('a CMS page shows the API content after sanitizing it, and unknown or missing slugs are not found', async ({ page, request }, testInfo) => {
  const cms = await apiJson<{ title: string; html: string }>(request, `/content/pages/tadoku/${seededPage}`)
  const response = await page.goto(`/pages/${seededPage}`)
  expect(response?.status()).toBe(200)
  await expect(page).toHaveTitle(`${cms.title} · Tadoku`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(cms.title)
  expect((await prose(page).textContent())!.replace(/\s+/g, ' ').trim()).toBe(await visibleText(page, cms.html))
  await expectSanitized(page)
  await hydrated(page)
  await expectSanitized(page)
  await page.screenshot({ path: testInfo.outputPath('cms-page-1280.png'), fullPage: true })

  await page.setViewportSize({ width: 390, height: 900 })
  await expectContained(page)
  await page.screenshot({ path: testInfo.outputPath('cms-page-390.png'), fullPage: true })

  for (const path of [`/pages/webv3-e2e-missing-${Date.now()}`, `/blog/posts/webv3-e2e-missing-${Date.now()}`]) {
    const missing = await page.goto(path)
    expect(missing?.status(), path).toBe(404)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found')
  }
})

test('the blog lists the API posts, pages through them and opens a post', async ({ page, request }, testInfo) => {
  const first = await posts(request)
  await page.goto('/blog')
  await expect(page).toHaveTitle('Blog · page 1 · Tadoku')
  if (first.total_size === 0) {
    await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText('No blog posts yet')
    return
  }
  await expectBlogPage(page, first, 1)
  await page.screenshot({ path: testInfo.outputPath('blog-1280.png'), fullPage: true })
  await hydrated(page)

  let opened = first.posts[0]
  if (first.total_size > pageSize) {
    await page.getByRole('navigation', { name: 'Blog pages' }).getByRole('link', { name: 'Next page' }).click()
    await expect(page).toHaveURL(/\/blog\/2$/)
    const second = await posts(request, 2)
    await expectBlogPage(page, second, 2)
    opened = second.posts[0]
    await olderPosts(page).getByRole('link', { name: opened.title, exact: true }).first().click()
  } else {
    await page.getByRole('region', { name: opened.title, exact: true }).getByRole('heading', { level: 2 }).getByRole('link').click()
  }

  await expect(page).toHaveURL(new RegExp(`/blog/posts/${opened.slug}$`))
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(opened.title)
  await expect(page).toHaveTitle(`${opened.title} · Blog · Tadoku`)
  await expect(prose(page)).not.toBeEmpty()
  await expectSanitized(page)
  await page.screenshot({ path: testInfo.outputPath('blog-post-1280.png'), fullPage: true })
  await page.setViewportSize({ width: 390, height: 900 })
  await expectContained(page)
  await page.screenshot({ path: testInfo.outputPath('blog-post-390.png'), fullPage: true })

  await page.getByRole('link', { name: 'Blog', exact: true }).first().click()
  await expect(page).toHaveURL(/\/blog\/1$/)
  await expectContained(page)
  await page.screenshot({ path: testInfo.outputPath('blog-390.png'), fullPage: true })

  const past = Math.ceil(first.total_size / pageSize) + 1
  await page.goto(`/blog/${past}`)
  await expect(page.getByRole('main').getByRole('heading', { level: 2 })).toHaveText(`There is no page ${past}`)
  await expect(olderPosts(page)).toHaveCount(0)
})

async function expectExcerpt(page: Page, adminContext: BrowserContext, content: string, expected: string) {
  const slug = `reading-${randomUUID()}`
  const title = `Reading notes ${slug.slice(-8)}`
  // A fast runner clock would schedule the post instead of publishing it.
  const now = (await adminContext.request.get(`${api}/authz/current-user/role`)).headers().date
  const created = await adminContext.request.post(`${api}/content/posts/tadoku`, {
    data: { slug, title, content, published_at: new Date(now).toISOString() },
  })
  expect(created.status()).toBe(201)
  const { id } = await created.json() as { id: string }
  try {
    const lead = page.getByRole('region', { name: title, exact: true })
    await expect(async () => {
      await page.goto('/blog/1')
      await expect(lead).toBeVisible()
    }).toPass({ timeout: 25_000 })
    await lead.screenshot({ path: test.info().outputPath('excerpt.png') })
    await expect(lead.getByRole('paragraph').last()).toHaveText(expected)
  } finally {
    expect((await adminContext.request.delete(`${api}/content/posts/tadoku/${id}`)).status()).toBe(204)
  }
}

test('the blog excerpt keeps prose, arithmetic and inline code without Markdown markers', async ({ adminContext, page }) => {
  test.skip(!admin.email || !admin.password, 'Set E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
  const content = '## Languages\n\nC# and [C++](/pages/manual) are different. ![Cover](/favicon.png)\n\n- Example\n    - 5 - 3 > 1'
    + '\n\n5 * 3 * 2\nUse `C#` for this example.\n_emphasis_\n\n+ First item\n\n1. Next item\n\nAbove\n\n---\n\nBelow'
    + '\n\n| Pages | Books |\n| --- | --- |\n| 12 | 4 |'
  await expectExcerpt(page, adminContext, content, 'Languages C# and C++ are different. Example 5 - 3 > 1'
    + ' 5 * 3 * 2 Use C# for this example. emphasis First item Next item Above Below Pages Books 12 4')
})

test('the blog excerpt skips images without leaving a space before the ellipsis', async ({ adminContext, page }) => {
  test.skip(!admin.email || !admin.password, 'Set E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
  await expectExcerpt(page, adminContext, 'word '.repeat(99) + '![Cover](/cover.png) next word', 'word '.repeat(99) + 'next…')
})

test('published content an administrator adds appears, sanitized and paginated, while drafts stay hidden', async ({ adminContext, browser }, testInfo) => {
  test.skip(!admin.email || !admin.password, 'Set E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
  await ensureContent(adminContext)
  const context = await browser.newContext()
  const page = await context.newPage()
  const first = await posts(context.request)
  expect(first.total_size).toBeGreaterThan(pageSize)

  // Signed-out blog reads can be seconds old, and `ensureContent` may just have published.
  await expect(async () => {
    await page.goto('/blog/1')
    await expectBlogPage(page, first, 1)
    await page.goto('/blog/2')
    await expectBlogPage(page, await posts(context.request, 2), 2)
  }).toPass({ timeout: 25_000 })
  await expect(page.getByText('Webv3 draft post')).toHaveCount(0)

  for (const draft of ['/blog/posts/webv3-e2e-draft-post', '/pages/webv3-e2e-draft-page']) {
    expect((await page.goto(draft))?.status(), draft).toBe(404)
    await expect(page.getByRole('heading', { level: 1 })).toHaveText('Page not found')
  }

  expect((await page.goto(`/pages/${hostilePage.slug}`))?.status()).toBe(200)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(hostilePage.title)
  await expect(prose(page).locator('#kept')).toHaveText('Kept bold and a link.')
  await expect(prose(page).locator('#kept a')).toHaveAttribute('href', '/blog/1')
  await hydrated(page)
  await expectSanitized(page)
  await page.screenshot({ path: testInfo.outputPath('cms-sanitized.png'), fullPage: true })

  // Content images load as they approach the viewport; a CMS image keeps the size its author gave it.
  await page.goto(`/pages/${imagesPage.slug}`)
  const cms = prose(page).getByRole('img', { name: 'CMS image' })
  await expect(cms).toHaveAttribute('loading', 'lazy')
  await expect(cms).toHaveAttribute('decoding', 'async')
  await expect(cms).toHaveAttribute('width', '320')
  await expect(cms).toHaveAttribute('height', '180')
  await page.goto(`/blog/posts/${imagesPost.slug}`)
  const markdown = prose(page).getByRole('img', { name: 'Markdown image' })
  await expect(markdown).toHaveAttribute('loading', 'lazy')
  await expect(markdown).toHaveAttribute('decoding', 'async')

  await page.goto(`/blog/posts/${bodyPost.slug}`)
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(bodyPost.title)
  await expect(prose(page).getByRole('heading', { level: 2 })).toHaveText('Reading notes')
  await expect(prose(page).getByRole('paragraph')).toHaveText('The first paragraph of the post.')
  await expect(prose(page).getByRole('listitem')).toHaveText(['First point', 'Second point'])
  await context.close()
})

test('active announcements show above pages until this browser dismisses them', async ({ page, adminContext, browser }, testInfo) => {
  test.skip(!api || !admin.email, 'Set TADOKU_API_URL and E2E_SECOND_EMAIL')
  const content = `Webv3 announcement check ${randomUUID().slice(0, 8)}`
  const created = await adminContext.request.post(`${api}/content/announcements/tadoku`, {
    data: {
      title: content,
      content,
      style: 'info',
      href: '/pages/manual',
      starts_at: new Date(Date.now() - 3_600_000).toISOString(),
      ends_at: new Date(Date.now() + 3_600_000).toISOString(),
    },
  })
  expect(created.status(), 'announcement creation').toBe(201)
  const { id } = await created.json() as { id: string }
  const ended = randomUUID()

  try {
    await page.addInitScript(stale => {
      if (!localStorage.getItem('dismissed_announcements')) localStorage.setItem('dismissed_announcements', JSON.stringify([stale]))
    }, ended)
    await openBlogWithAnnouncement(page, content)
    const banner = page.getByRole('main').getByRole('status').filter({ hasText: content })
    await expect(banner).toBeVisible()
    await expect(banner.getByRole('link', { name: 'Learn more' })).toHaveAttribute('href', '/pages/manual')
    await page.screenshot({ path: testInfo.outputPath('announcement.png') })

    await banner.getByRole('button', { name: 'Dismiss announcement' }).click()
    await expect(banner).toHaveCount(0)
    // Storing the dismissal forgets the one for the announcement that ended.
    expect(JSON.parse((await page.evaluate(() => localStorage.getItem('dismissed_announcements')))!)).toEqual([id])
    await page.reload()
    await hydrated(page)
    await expect(banner).toHaveCount(0)

    // A browser that blocks storage still closes the announcement, and says it may come back.
    const blocked = await browser.newContext()
    await blocked.addInitScript(() => {
      Object.defineProperty(window, 'localStorage', { get() { throw new DOMException('Storage disabled', 'SecurityError') } })
    })
    const blockedPage = await blocked.newPage()
    await blockedPage.goto('/blog/1')
    const blockedBanner = blockedPage.getByRole('main').getByRole('status').filter({ hasText: content })
    await blockedBanner.getByRole('button', { name: 'Dismiss announcement' }).click()
    await expect(blockedBanner).toHaveCount(0)
    await expect(blockedPage.getByText('Couldn’t save that you closed this. It may show up again.')).toBeVisible()
    await blockedPage.screenshot({ path: testInfo.outputPath('announcement-not-remembered.png') })
    await blocked.close()
  } finally {
    await adminContext.request.delete(`${api}/content/announcements/tadoku/${id}`)
  }
})
