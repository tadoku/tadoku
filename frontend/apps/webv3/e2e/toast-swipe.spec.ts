import { changeStatus, deleteOpen, draftPost, proveBranch, publishing, toasts, unique } from './admin-content-helpers'
import { admin, api, expect, test, webv3 } from './logging-fixtures'

test('a swiped toast leaves the way it was swiped, and with reduced motion fades where it was let go', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1280, height: 800 })
  const run = unique()
  await draftPost(page, 'tadoku', `Webv3 swipe ${run}`, `<p>Swipe ${run}</p>`)

  const swipes = [
    { side: 'x', reducedMotion: 'no-preference' },
    { side: 'y', reducedMotion: 'no-preference' },
    { side: 'x', reducedMotion: 'reduce' },
    { side: 'y', reducedMotion: 'reduce' },
  ] as const
  // Publishing and unpublishing in turn raises a toast for each swipe.
  for (const [index, { side, reducedMotion }] of swipes.entries()) {
    const swipe = `${side === 'x' ? 'right' : 'down'}, reduced motion ${reducedMotion}`
    await page.emulateMedia({ reducedMotion })
    if (index % 2) await changeStatus(page, 'Unpublish')
    else await publishing(page).getByRole('button', { name: 'Publish', exact: true }).click()
    const text = toasts(page).getByText(index % 2 ? 'Unpublished.' : 'Published.', { exact: true })
    const toast = toasts(page).getByRole('dialog').filter({ has: text })
    await expect(toast).toBeVisible()
    await toast.evaluate(element => Promise.all(element.getAnimations().map(animation => animation.finished)))

    const box = (await text.boundingBox())!
    const from = { x: box.x + 5, y: box.y + box.height / 2 }
    await page.mouse.move(from.x, from.y)
    await page.mouse.down()
    await page.mouse.move(from.x + (side === 'x' ? 80 : 0), from.y + (side === 'y' ? 60 : 0), { steps: 8 })
    const released = (await toast.boundingBox())![side]
    // The toast's place in every frame from here until it is gone.
    const leaving = await toast.evaluateHandle((element, axis) => ({
      done: new Promise<number[]>(resolve => {
        const places: number[] = []
        const record = () => {
          if (!element.isConnected) return resolve(places)
          places.push(element.getBoundingClientRect()[axis])
          requestAnimationFrame(record)
        }
        requestAnimationFrame(record)
      }),
    }), side)
    await page.mouse.up()
    const places = await leaving.evaluate(({ done }) => done)
    expect(places.length, `${swipe}: the toast leaves over several frames`).toBeGreaterThan(3)
    expect(Math.min(...places), `${swipe}: the toast never moves back`).toBeGreaterThanOrEqual(released - 1)
    if (reducedMotion === 'reduce') expect(Math.max(...places), `${swipe}: the toast stays in place`).toBeLessThanOrEqual(released + 1)
    else expect(Math.max(...places), `${swipe}: the toast carries on`).toBeGreaterThan(released + 20)
    await expect(toast).toHaveCount(0)
  }
  await deleteOpen(page, 'post')
})
