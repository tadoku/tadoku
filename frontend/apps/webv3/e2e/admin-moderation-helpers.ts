import type { Page, Route } from '@playwright/test'
import { admin, expect, hydrated, reader } from './logging-fixtures'
import { serverFunctionIds } from './server-function-ids'

export async function holdModeration(
  page: Page,
  fn: 'getParticipants' | 'getLogs' | 'getAudit',
  action: () => Promise<unknown>,
  match = '',
) {
  const ids = serverFunctionIds('src/lib/contest-moderation.ts', fn)
  let hold: (route: Route) => void
  const pending = new Promise<Route>(resolve => { hold = resolve })
  await page.route(url => ids.some(id => url.pathname.endsWith(`/_serverFn/${id}`))
    && Boolean(url.searchParams.get('payload')?.includes(match)), route => hold(route), { times: 1 })
  await action()
  return pending
}

export async function openModeration(page: Page, contestId: string) {
  await page.goto(`/contests/${contestId}/moderation`)
  await hydrated(page)
  await expect(page.getByRole('link', { name: 'Back to site' })).toHaveAttribute('href', `/contests/${contestId}/leaderboard/1`)
}

export async function openReaderFromModeration(page: Page, contestId: string) {
  await page.setViewportSize({ width: 1920, height: 1000 })
  await openModeration(page, contestId)
  const returnStep = await page.evaluate(() => history.length)
  // Opening the editor pushes history. Return to that entry so Forward still reaches Users.
  await page.getByRole('button', { name: 'Update registration' }).click()
  await expect(page.getByText(`${reader.name} ·`, { exact: false })).toBeVisible()
  const start = await page.evaluate(() => performance.timeOrigin)
  const moderationStep = await page.evaluate(() => history.length)
  await page.getByRole('link', { name: 'Back to site' }).click()
  await expect(page).toHaveURL(url => url.pathname === `/contests/${contestId}/leaderboard/1`)
  const site = page.getByRole('navigation', { name: 'Main navigation' })
  await site.getByRole('button', { name: admin.name, exact: true }).click()
  await page.getByRole('menuitem', { name: 'Admin', exact: true }).click()
  await page.getByRole('navigation', { name: 'Admin sections' }).getByRole('link', { name: 'Users' }).click()
  const search = page.getByRole('searchbox', { name: 'Name or email' })
  await search.fill(reader.name)
  await search.press('Enter')
  await page.getByRole('list', { name: /Users matching/ }).getByRole('link', { name: new RegExp(reader.name) }).click()
  return { start, moderationStep, returnStep }
}

export async function replaceJapaneseWithSpanish(page: Page) {
  await page.getByRole('combobox', { name: 'Languages' }).fill('Spanish')
  await page.getByRole('option', { name: 'Spanish', exact: true }).click()
  await page.getByRole('button', { name: 'Remove Japanese' }).click()
  await page.getByRole('button', { name: 'Save changes' }).click()
  await expect(page.getByText(/0 logs · Spanish/)).toBeVisible()
}
