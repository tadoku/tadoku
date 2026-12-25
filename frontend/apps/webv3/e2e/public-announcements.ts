import { expect, type Page } from '@playwright/test'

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
