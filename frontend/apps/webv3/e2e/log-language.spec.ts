import { randomUUID } from 'node:crypto'
import type { BrowserContext, Locator } from '@playwright/test'
import { serverFunctionId } from '../server-function-id.mjs'
import { admin, api, expect, hydrated, test, webv3 } from './logging-fixtures'

const title = '静かな森を歩く'

async function reading(context: BrowserContext, description = title, tags: string[] = []) {
  const response = await context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 1, unit_key: 'pages', amount: 5, description, tags },
  })
  expect(response.status()).toBe(200)
  return await response.json() as { id: string }
}

async function english(label: Locator) {
  expect(await label.evaluate(node => node.closest('[lang]')?.getAttribute('lang'))).toBe('en')
}

test('admin log titles and back links keep the description language separate from English labels', async ({ learner, adminContext }, testInfo) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and fixture credentials')
  const log = await reading(learner.context)
  const hiddenTitle = '夜の湖'
  const hidden = await reading(learner.context, hiddenTitle, ['nsfw'])
  const page = await learner.context.newPage()
  for (const action of ['edit', 'contests']) {
    await page.goto(`/logs/${log.id}/${action}`)
    await hydrated(page)
    const back = page.getByRole('link', { name: title, exact: true })
    await expect(back).toHaveAttribute('href', `/logs/${log.id}`)
    const label = back.getByText(title, { exact: true })
    await expect(label).toHaveAttribute('lang', 'ja')
    await expect(label).toHaveCSS('unicode-bidi', 'isolate')
    await page.screenshot({ path: testInfo.outputPath(action + '.png') })
  }

  const moderator = await adminContext.newPage()
  await moderator.goto(`/admin/users/${learner.id}/logs`)
  await hydrated(moderator)
  const entries = moderator.getByRole('list', { name: 'Log entries' })
  const visible = entries.getByRole('link', { name: title, exact: true })
  await expect(visible).toHaveAttribute('href', `/logs/${log.id}`)
  await expect(visible.getByText(title, { exact: true })).toHaveAttribute('lang', 'ja')
  const fallback = entries.getByRole('link', { name: 'Japanese reading', exact: true })
  await expect(fallback).toHaveAttribute('href', `/logs/${hidden.id}`)
  await english(entries.getByText('Japanese reading', { exact: true }))
  const reveal = entries.getByRole('button', { name: 'Reveal NSFW description', exact: true })
  await english(reveal)
  await reveal.press('Enter')
  await english(entries.getByRole('button', { name: 'Hide NSFW description', exact: true }))
  await expect(entries.getByText(hiddenTitle, { exact: true })).toHaveAttribute('lang', 'ja')
  await moderator.screenshot({ path: testInfo.outputPath('admin-reveal.png') })
})

test('non-Latin descriptions stay isolated without a usable language code', async ({ returningLearner, adminContext }, testInfo) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development URLs and fixture credentials')
  const page = await adminContext.newPage()
  // The upstream API requires a code. Supply these three cases only to the admin page's Logs read.
  const logs = [['malformed', 'not_a_tag'], ['empty', ''], ['missing', undefined]].map(([kind, descriptionCode]) => ({
    id: randomUUID(), name: `${title} ${kind}`, descriptionCode, language: 'Japanese',
    activity: { id: 1, name: 'Reading' }, amount: '5 pages', score: 5, tags: [], contests: [],
    nsfwDescription: null, createdAt: '2025-01-01T00:00:00Z', deleted: false,
  }))
  const reads = [
    serverFunctionId('src/lib/admin-users.ts', 'getUserLogs'),
    Buffer.from(JSON.stringify({ file: '/src/lib/admin-users.ts?tss-serverfn-split', export: 'getUserLogs_createServerFn_handler' }))
      .toString('base64url'),
  ]
  await page.route(url => reads.some(id => url.pathname.endsWith(`/_serverFn/${id}`)), route =>
    route.fulfill({ json: { result: { ok: true, data: { logs, page: 1, total: logs.length } } } }))
  await page.goto(`/admin/users/${returningLearner.id}/contests`)
  await hydrated(page)
  await page.getByRole('navigation', { name: 'User sections' }).getByRole('link', { name: 'Logs', exact: true }).click()
  for (const { name } of logs) {
    const text = page.getByRole('link', { name, exact: true }).getByText(name, { exact: true })
    await expect(text).toHaveCSS('unicode-bidi', 'isolate')
    await expect(text).toHaveAttribute('dir', 'auto')
    expect(await text.getAttribute('lang')).toBeNull()
  }
  await page.screenshot({ path: testInfo.outputPath('unsupported-codes.png') })
})
