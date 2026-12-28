import type { CDPSession, Locator, Page } from '@playwright/test'
import { filtersButton, sheet as filterSheet } from './board-filters'
import { api, expect, hydrated, test, type Learner } from './logging-fixtures'

const top = (sheet: Locator) => sheet.evaluate(element => element.getBoundingClientRect().top)

/** Drags one finger down from `at` by `distance` px in steps `gap` ms apart, after holding still for `hold` ms. */
async function drag(touch: CDPSession, at: { x: number; y: number }, { distance, steps, gap = 0, hold = 0 }: { distance: number; steps: number; gap?: number; hold?: number }) {
  await touch.send('Input.dispatchTouchEvent', { type: 'touchStart', touchPoints: [at] })
  await new Promise(resolve => setTimeout(resolve, hold))
  for (let step = 1; step <= steps; step++) {
    await touch.send('Input.dispatchTouchEvent', { type: 'touchMove', touchPoints: [{ x: at.x, y: at.y + distance * step / steps }] })
    if (gap) await new Promise(resolve => setTimeout(resolve, gap))
  }
  await touch.send('Input.dispatchTouchEvent', { type: 'touchEnd', touchPoints: [] })
}

/** Opens a phone's Filters sheet once its values have loaded, and returns where it rests, its height and its title's centre. */
async function openSheet(page: Page) {
  await filtersButton(page).click()
  const sheet = filterSheet(page)
  await expect(sheet.getByRole('checkbox', { name: /^podcast/ })).toBeVisible()
  await expect(sheet.getByRole('status')).toHaveCount(0)
  await sheet.evaluate(element => Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)))
  const box = (await sheet.boundingBox())!
  const title = (await sheet.getByRole('heading', { name: 'Filters' }).boundingBox())!
  return { sheet, resting: box.y, height: box.height, at: { x: title.x + title.width / 2, y: title.y + title.height / 2 } }
}

async function statistics(learner: Learner) {
  const response = await learner.context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 900, tags: ['podcast'], registration_ids: [] },
  })
  expect(response.status(), await response.text()).toBe(200)
  const page = await learner.context.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/profile/${learner.id}/statistics`)
  await hydrated(page)
  return { page, touch: await learner.context.newCDPSession(page) }
}

test('a phone\'s Filters sheet closes on a quick short drag down, even after a 1s hold, and settles back after a slow one', async ({ learner }, testInfo) => {
  const { page, touch } = await statistics(learner)
  const { sheet, resting, height, at } = await openSheet(page)
  await page.screenshot({ path: testInfo.outputPath('sheet-open.png') })

  await drag(touch, at, { distance: height / 8, steps: 12, gap: 100 })
  await expect(sheet).toBeVisible()
  await expect.poll(() => top(sheet)).toBe(resting)

  await drag(touch, at, { distance: height / 8, steps: 6, hold: 1000 })
  await expect(sheet).toBeHidden()
  await expect(filtersButton(page)).toBeFocused()
})

test('a phone\'s Filters sheet closed mid-drag ignores a hover after reopening and still closes on a drag', async ({ learner }) => {
  const { page, touch } = await statistics(learner)
  let { sheet, resting, height, at } = await openSheet(page)
  await page.mouse.move(at.x, at.y)
  await page.mouse.down()
  await page.mouse.move(at.x, at.y + height / 8, { steps: 4 })
  await expect.poll(() => top(sheet)).toBeGreaterThan(resting)
  await page.keyboard.press('Escape')
  await expect(sheet).toBeHidden()
  await page.mouse.up()

  ;({ sheet, resting, height, at } = await openSheet(page))
  await page.mouse.move(at.x, at.y)
  await page.mouse.move(at.x, at.y + height / 8, { steps: 4 })
  expect(await sheet.evaluate(element => element.style.transform)).toBe('')
  expect(await top(sheet)).toBe(resting)

  await drag(touch, at, { distance: height / 3, steps: 6 })
  await expect(sheet).toBeHidden()
})
