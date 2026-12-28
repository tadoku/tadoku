import type { CDPSession, Locator } from '@playwright/test'
import { api, expect, test } from './logging-fixtures'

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

test('a phone\'s Filters sheet closes on a quick 60px drag down, even after a 1s hold, and settles back after a slow one', async ({ learner }, testInfo) => {
  const response = await learner.context.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 900, tags: ['podcast'], registration_ids: [] },
  })
  expect(response.status(), await response.text()).toBe(200)
  const page = await learner.context.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  await page.goto(`/profile/${learner.id}/statistics`)
  const filters = page.getByRole('button', { name: 'Filters', exact: true })
  await filters.click()
  const sheet = page.getByRole('dialog', { name: 'Filters' })
  await expect(sheet).toBeVisible()
  await sheet.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
  const resting = await top(sheet)
  const title = await sheet.getByRole('heading', { name: 'Filters' }).boundingBox()
  const at = { x: title!.x + title!.width / 2, y: title!.y + title!.height / 2 }
  await page.screenshot({ path: testInfo.outputPath('sheet-open.png') })
  const touch = await learner.context.newCDPSession(page)

  await drag(touch, at, { distance: 60, steps: 12, gap: 100 })
  await expect(sheet).toBeVisible()
  await expect.poll(() => top(sheet)).toBe(resting)

  await drag(touch, at, { distance: 60, steps: 6, hold: 1000 })
  await expect(sheet).toBeHidden()
  await expect(filters).toBeFocused()
})
