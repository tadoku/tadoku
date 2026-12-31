import type { Page } from '@playwright/test'
import { expect, hydrated } from './logging-fixtures'

export async function openModeration(page: Page, contestId: string) {
  await page.goto(`/contests/${contestId}/moderation`)
  await hydrated(page)
  await expect(page.getByRole('link', { name: 'Back to site' })).toHaveAttribute('href', `/contests/${contestId}/leaderboard/1`)
}
