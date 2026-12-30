import { randomUUID } from 'node:crypto'
import type { BrowserContext, Page } from '@playwright/test'
import { api, expect, test } from './logging-fixtures'

export async function expectExcerpt(page: Page, adminContext: BrowserContext, content: string, expected: string) {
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
