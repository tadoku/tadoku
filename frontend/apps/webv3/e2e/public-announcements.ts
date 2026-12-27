import { expect, type BrowserContext, type Page } from '@playwright/test'
import { api } from './logging-fixtures'

/** Creates a running announcement and returns its ID; the test deletes it. */
export async function announce(context: BrowserContext, content: string, href: string | null = null) {
  const created = await context.request.post(`${api}/content/announcements/tadoku`, {
    data: {
      title: 'Announcement check',
      content,
      style: 'info',
      href,
      starts_at: new Date(Date.now() - 60_000).toISOString(),
      ends_at: new Date(Date.now() + 3_600_000).toISOString(),
    },
  })
  expect(created.ok(), `announcement creation answered ${created.status()}`).toBe(true)
  return (await created.json() as { id: string }).id
}

/**
 * The server can reuse a signed-out visitor's announcement list for ten seconds.
 * Check the HTML before navigating so the first visit still tests the browser's stored dismissals.
 */
export async function openBlogWithAnnouncement(page: Page, text: string) {
  await expect.poll(async () => {
    const response = await page.request.get('/blog/1')
    return response.ok() && (await response.text()).includes(text)
  }, { message: 'the blog serves the new announcement', timeout: 15_000, intervals: [500, 1_000, 2_000] }).toBe(true)
  await page.goto('/blog/1')
}
