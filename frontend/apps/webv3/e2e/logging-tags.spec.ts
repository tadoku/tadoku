import {
  addTags,
  api,
  branch,
  contestStepUrl,
  createLog,
  expect,
  fillDraft,
  openForm,
  savedLogId,
  savedLogUrl,
  statValue,
  test,
} from './logging-fixtures'
import { score } from './standings'

for (const action of ['Tab', 'the matching sidebar button', 'Log activity']) {
  test(`a typed tag survives ${action} without Enter`, async ({ returningLearner }) => {
    const page = await returningLearner.context.newPage()
    await openForm(page)
    await page.getByLabel('Language', { exact: true }).selectOption('jpn')
    const [reading] = await page.getByLabel('Activity', { exact: true }).selectOption({ label: 'Reading' })
    await page.getByLabel('Unit', { exact: true }).selectOption('pages')
    const estimate = page.getByText(/^Estimated score:/).getByRole('strong')
    const manga = page.locator('aside').getByText('manga', { exact: true })
    const input = page.getByRole('combobox', { name: /^Tags \(/ })
    const chip = page.getByRole('button', { name: 'Remove manga', exact: true })
    await addTags(page, ['manga'])
    await fillDraft(page, '100', `Typed tag ${action} ${Date.now()}`)
    await expect(estimate).toHaveText(/\d/)
    const confirmed = await estimate.innerText()
    await manga.click()
    await expect(chip).toHaveCount(0)
    const untagged = await page.request.post(`${api}/immersion/logs/score-preview`, {
      data: { language_code: 'jpn', activity_id: Number(reading), unit_key: 'pages', amount: 100, tags: [] },
    })
    expect(untagged.status()).toBe(200)
    await expect(estimate).toHaveText(score.format((await untagged.json()).platform.score))

    // While suggestions are open, Base UI hides the rest of the form from role queries.
    const submit = page.locator('form').getByText('Log activity', { exact: true })
    // Open suggestions below Tags so the list expands over the button on pointerdown.
    if (action === 'Log activity') await submit.scrollIntoViewIfNeeded()
    await input.fill('manga')
    await expect(input).toHaveAttribute('aria-expanded', 'true')
    if (action !== 'Log activity') {
      if (action === 'Tab') await input.press('Tab')
      else await manga.click()
      await expect(chip).toBeVisible()
      await expect(manga).toHaveAttribute('aria-pressed', 'true')
      await expect(estimate).toHaveText(confirmed)
    }

    await submit.click()
    await page.waitForURL(url => savedLogUrl.test(url.href) || contestStepUrl.test(url.href))
    const id = savedLogId(page)
    const response = await page.request.get(`${api}/immersion/logs/${id}`)
    expect(response.headers()['x-dev-selected']).toBe(branch)
    const saved = await response.json()
    await page.goto(`/logs/${id}`)
    await expect(statValue(page, 'Tags')).toHaveText('manga')
    await expect(statValue(page, 'Score')).toContainText(score.format(saved.score))
  })
}

test('tags that save as the same text only take one slot each', async ({ returningLearner }, testInfo) => {
  const page = await returningLearner.context.newPage()
  await openForm(page)
  await fillDraft(page, '2', 'Tag spelling')
  await addTags(page, ['İ', 'i', 'ΟΣ', 'οσ'])
  await page.getByRole('combobox', { name: /^Tags \(/ }).press('Escape')
  await page.screenshot({ path: testInfo.outputPath('tag-chips.png') })
  await expect(page.getByRole('button', { name: /^Remove / })).toHaveCount(2)

  await createLog(page)
  await page.reload()
  await expect(statValue(page, 'Tags')).toHaveText('i, οσ')
  await page.screenshot({ path: testInfo.outputPath('saved-tags.png') })
})

test('Add stays highlighted when tag suggestions arrive before Enter', async ({ newcomer }) => {
  const page = await newcomer.context.newPage()
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route(url => url.pathname.includes('/_serverFn/') && url.search.includes('query'), async route => {
    await pending
    await route.continue()
  })
  await openForm(page)
  const input = page.getByRole('combobox', { name: /^Tags \(/ })
  await input.fill('pod')
  await input.press('ArrowUp')
  const add = page.getByRole('option', { name: 'Add “pod”' })
  await expect(input).toHaveAttribute('aria-activedescendant', (await add.getAttribute('id'))!)
  release()
  await expect(page.getByRole('option', { name: 'podcast' })).toBeVisible()
  await expect(input).toHaveAttribute('aria-activedescendant', (await add.getAttribute('id'))!)
  await input.press('Enter')
  await expect(page.getByRole('button', { name: 'Remove pod', exact: true })).toBeVisible()
})
