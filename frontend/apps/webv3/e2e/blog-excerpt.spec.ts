import { randomUUID } from 'node:crypto'
import type { BrowserContext, Page } from '@playwright/test'
import { admin, api, expect, test } from './logging-fixtures'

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
