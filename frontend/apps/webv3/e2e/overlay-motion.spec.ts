import type { Page } from '@playwright/test'
import { accountId, api, chooseLogAction, expect, hydrated, reader, test, webv3 } from './logging-fixtures'

/** Records how long each transition the browser starts on a dialog lasts, and returns the longest since it last asked. */
async function dialogTransitions(page: Page) {
  await page.addInitScript(() => {
    const durations: number[] = []
    Object.assign(window, { dialogDurations: durations })
    document.addEventListener('transitionrun', ({ target, propertyName }) => {
      if (!(target instanceof Element) || target.getAttribute('role') !== 'dialog') return
      const transition = target.getAnimations().find(each => (each as CSSTransition).transitionProperty === propertyName)
      if (transition) durations.push(Number(transition.effect!.getComputedTiming().duration))
    })
  })
  return () => page.evaluate(() => {
    const { dialogDurations } = window as unknown as { dialogDurations: number[] }
    return Math.max(0, ...dialogDurations.splice(0))
  })
}

test('a dialog and a phone sheet leave faster than they arrive', async ({ readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development URLs and fixture credentials')
  const created = await readerContext.request.post(`${api}/immersion/logs`, {
    data: { language_code: 'jpn', activity_id: 2, duration_seconds: 600, tags: [], description: `motion-${Date.now()}`, registration_ids: [] },
  })
  expect(created.status()).toBe(200)
  const { id } = await created.json() as { id: string }
  const page = await readerContext.newPage()
  await page.setViewportSize({ width: 390, height: 844 })
  const longest = await dialogTransitions(page)

  /** Opens and closes the dialog, waiting for each way to start, and compares how long they last. */
  const expectQuickExit = async (name: string | RegExp, open: () => Promise<void>, close: string | RegExp) => {
    const dialog = page.getByRole('dialog', { name })
    await open()
    await expect(dialog).toBeVisible()
    await dialog.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))
    const arriving = await longest()
    expect(arriving, 'the dialog arrives with a transition').toBeGreaterThan(0)
    await dialog.getByRole('button', { name: close, exact: true }).click()
    await expect(dialog).toHaveCount(0)
    const leaving = await longest()
    expect(leaving, 'the dialog leaves with a transition').toBeGreaterThan(0)
    expect(leaving, 'leaving is faster than arriving').toBeLessThan(arriving)
  }

  await page.goto(`/logs/${id}`)
  await hydrated(page)
  await expectQuickExit('Delete this log?', () => chooseLogAction(page, 'Delete log'), 'Keep log')

  await page.goto(`/profile/${await accountId(readerContext)}/statistics`)
  await hydrated(page)
  await expectQuickExit(/^Filters/, () => page.getByRole('button', { name: /^Filters/ }).click(), /^Close/)
})
