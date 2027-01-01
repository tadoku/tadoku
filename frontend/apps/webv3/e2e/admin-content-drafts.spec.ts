import type { Request, Route } from '@playwright/test'
import {
  adminHydrated,
  adminSections,
  changeStatus,
  deleteOpen,
  documentLink,
  draftPost,
  editor,
  namespaceButton,
  namespaceList,
  pressWhileClosing,
  preview,
  proveBranch,
  publishAt,
  publishing,
  statusRow,
  titleBox,
  toasted,
  toasts,
  typeContent,
  unique,
} from './admin-content-helpers'
import { admin, api, expect, isSaveRequest, test, webv3 } from './logging-fixtures'
import { serverFunctionIds } from './server-function-ids'

test('an admin can dismiss Saved while the new draft opens', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  const ids = serverFunctionIds('src/lib/admin-content.ts', 'getContentItem')
  let hold: (route: Route) => void
  const pending = new Promise<Route>(resolve => { hold = resolve })
  await page.route(url => ids.some(id => url.pathname.endsWith(`/_serverFn/${id}`)), route => hold(route), { times: 1 })

  await draftPost(page, `notice-${unique()}`, 'Reading notes', 'Chapter one')
  const read = await pending
  const saved = toasted(page, 'Saved.')
  await expect(saved).toBeVisible()
  await expect(page.getByRole('main')).toHaveAttribute('inert', '')
  await toasts(page).getByRole('button', { name: 'Dismiss notification' }).click()
  await expect(saved).toBeHidden()
  await read.continue()
  await expect(page.getByRole('form', { name: 'Edit post' })).toBeVisible()
  await expect(titleBox(page)).toBeEditable()
})

test('formatting page HTML preserves escaped quotes in a code sample', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1920, height: 1080 })
  await page.goto('/admin/pages/tadoku/new')
  await adminHydrated(page)
  const sample = String.raw`{"message":"She said \"Hello\"."}`
  await typeContent(page, /^Content/, `<div   class="example"><pre>${sample}</pre></div>`)
  await page.getByRole('button', { name: 'Format HTML' }).click()
  await expect(editor(page, /^Content/)).toContainText(/<div class="example">/)
  await expect(preview(page).locator('pre')).toHaveText(sample)
})

test('an editor keeps unsaved changes until the administrator discards them, and survives a failed refresh', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(120_000)
  await proveBranch(adminContext)
  const run = unique()
  const namespace = `drafts-${run}`
  const page = await adminContext.newPage()
  // The editor is under 900px wide here, so Edit, Preview and Versions are tabs.
  await page.setViewportSize({ width: 1440, height: 900 })
  const first = await draftPost(page, namespace, `Webv3 kept ${run}`, `Kept body ${run}`)
  const second = await draftPost(page, namespace, `Webv3 other ${run}`, `Other body ${run}`)
  // The list moves rows once it rereads the new post.
  await expect(documentLink(page, 'Posts', `Webv3 other ${run}`)).toHaveAttribute('aria-current', 'page')
  await documentLink(page, 'Posts', `Webv3 kept ${run}`).click()
  await expect(page).toHaveURL(`${webv3}${first}`)
  await expect(titleBox(page)).toHaveValue(`Webv3 kept ${run}`)
  await titleBox(page).fill(`Webv3 kept ${run} v2`)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(toasted(page, 'Saved.')).toBeVisible()

  // Saving from another tab shows the field that needs fixing.
  await titleBox(page).fill('')
  await page.getByRole('tab', { name: 'Preview' }).click()
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(page.getByRole('tab', { name: 'Edit' })).toHaveAttribute('aria-selected', 'true')
  await expect(titleBox(page)).toBeFocused()
  await expect(page.getByText('Enter a title.')).toBeVisible()

  // Leaving unsaved changes asks first, and keeping them stays.
  await titleBox(page).fill(`Webv3 kept ${run} unsaved`)
  const leave = page.getByRole('dialog', { name: 'Discard unsaved changes?' })
  await documentLink(page, 'Posts', `Webv3 other ${run}`).click()
  await leave.getByRole('button', { name: 'Keep editing' }).click()
  await expect(leave).toBeHidden()
  await namespaceButton(page).click()
  await namespaceList(page).getByRole('link', { name: /^tadoku \d+ posts?$/ }).click()
  await leave.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(`${webv3}${first}`)
  await expect(titleBox(page)).toHaveValue(`Webv3 kept ${run} unsaved`)
  const asked = page.waitForEvent('dialog')
  await page.close({ runBeforeUnload: true })
  const unload = await asked
  expect(unload.type(), 'closing the tab asks too').toBe('beforeunload')
  await unload.dismiss()
  await expect(titleBox(page)).toHaveValue(`Webv3 kept ${run} unsaved`)

  // Restoring a version over unsaved changes asks, then saves it at once.
  await page.getByRole('tab', { name: 'Versions' }).click()
  const history = page.getByRole('region', { name: 'Version history' })
  await expect(history.getByRole('button')).toHaveCount(2)
  await history.getByRole('button').last().click()
  await page.getByRole('button', { name: 'Restore this version' }).click()
  await page.getByRole('dialog', { name: 'Replace unsaved changes?' }).getByRole('button', { name: 'Restore', exact: true }).click()
  await expect(titleBox(page)).toHaveValue(`Webv3 kept ${run}`)
  await page.reload()
  await adminHydrated(page)
  await expect(titleBox(page)).toHaveValue(`Webv3 kept ${run}`)

  // A half-typed publish time is an unsaved change too, until it is cancelled.
  await changeStatus(page, 'Schedule…')
  await expect(publishAt(page)).toBeFocused()
  await page.keyboard.type('01')
  await documentLink(page, 'Posts', `Webv3 other ${run}`).click()
  await leave.getByRole('button', { name: 'Keep editing' }).click()
  await expect(page).toHaveURL(`${webv3}${first}`)
  await publishing(page).getByRole('button', { name: 'Cancel' }).click()
  await expect(publishAt(page)).toHaveCount(0)

  // Discarding leaves.
  await titleBox(page).fill(`Webv3 kept ${run} dropped`)
  await documentLink(page, 'Posts', `Webv3 other ${run}`).click()
  await leave.getByRole('button', { name: 'Discard changes' }).click()
  await expect(page).toHaveURL(`${webv3}${second}`)
  await expect(titleBox(page)).toHaveValue(`Webv3 other ${run}`)

  // A refresh that fails after saving keeps the editor open and says so. Only this namespace's reads fail: a failed
  // viewer read closes admin pages by design, and a hover preload or a stale query may read it at any time.
  const contentRead = (request: Request) => request.method() === 'GET' && request.url().includes(namespace)
  await page.route('**/_serverFn/**', route => contentRead(route.request())
    ? route.fulfill({ status: 503, contentType: 'text/plain', body: 'Service Unavailable' })
    : route.continue())
  await titleBox(page).fill(`Webv3 other ${run} saved`)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(toasted(page, 'Saved.')).toBeVisible()
  await expect(page.getByText('The latest copy of this post couldn’t be loaded.')).toBeVisible()
  await expect(titleBox(page)).toHaveValue(`Webv3 other ${run} saved`)
  await page.unrouteAll()
  await page.reload()
  await adminHydrated(page)
  await expect(page.getByText('The latest copy of this post couldn’t be loaded.')).toBeHidden()
  // The reloaded editor reads its versions too; on a slow machine that read can still be due when the next reads fail.
  await page.getByRole('tab', { name: 'Versions' }).click()
  await expect(page.getByRole('region', { name: 'Version history' })).toBeVisible()
  await page.getByRole('tab', { name: 'Edit' }).click()
  // So does a refresh whose request fails outright.
  await page.route('**/_serverFn/**', route => contentRead(route.request()) ? route.abort('failed') : route.continue())
  await titleBox(page).fill(`Webv3 other ${run} saved again`)
  await publishing(page).getByRole('button', { name: 'Save draft' }).click()
  await expect(toasted(page, 'Saved.')).toBeVisible()
  await expect(page.getByText('The latest copy of this post couldn’t be loaded.')).toBeVisible()
  await expect(titleBox(page)).toHaveValue(`Webv3 other ${run} saved again`)
  await page.unrouteAll()

  // One write runs at a time: while Publish is pending, the other writes and every field wait for it.
  let answer!: () => void
  const answered = new Promise<void>(resolve => { answer = resolve })
  await page.route('**/_serverFn/**', async route => {
    if (route.request().method() === 'POST') await answered
    await route.continue()
  })
  await publishing(page).getByRole('button', { name: 'Publish', exact: true }).click()
  await expect(publishing(page).getByRole('button', { name: 'Publishing…', exact: true })).toBeDisabled()
  await expect(publishing(page).getByRole('button', { name: 'Save draft' })).toBeDisabled()
  await expect(publishing(page).getByRole('button', { name: 'Edit address' })).toBeDisabled()
  await expect(publishing(page).getByRole('button', { name: 'Schedule…' })).toBeDisabled()
  await expect(publishing(page).getByRole('button', { name: 'Delete post…' })).toBeDisabled()
  await expect(titleBox(page)).not.toBeEditable()
  await expect(editor(page, /^Content/)).toHaveAttribute('contenteditable', 'false')
  await expect(page.getByRole('button', { name: 'Format Markdown' })).toBeDisabled()
  await page.getByRole('tab', { name: 'Versions' }).click()
  await page.getByRole('region', { name: 'Version history' }).getByRole('button').last().click()
  await expect(page.getByRole('button', { name: 'Restore this version' })).toBeDisabled()
  answer()
  await expect(publishing(page).getByRole('button', { name: 'Save changes', exact: true })).toBeEnabled()
  await expect(publishing(page).getByText('Published', { exact: true })).toBeVisible()
  await expect(page.getByRole('button', { name: 'Restore this version' })).toBeEnabled()
  await page.unrouteAll()

  await deleteOpen(page, 'post')
  await expect(page).toHaveURL(`${webv3}/admin/posts/${namespace}`)
  await page.goto(first)
  await adminHydrated(page)
  await deleteOpen(page, 'post')
  await expect(page).toHaveURL(`${webv3}/admin/posts/${namespace}`)
})

test('a schedule needs a future time, and Undo puts back only the publication, keeping a later restore', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(120_000)
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  const title = `Webv3 undo ${unique()}`
  await draftPost(page, 'tadoku', title, 'Undo body.')
  await changeStatus(page, 'Schedule…')
  await publishAt(page).fill('2000-01-01T09:00')
  await publishing(page).getByRole('button', { name: 'Schedule', exact: true }).click()
  await expect(publishing(page).getByText('Choose a time in the future.')).toBeVisible()
  await expect(statusRow(page).getByText('Draft', { exact: true })).toBeVisible()
  await publishing(page).getByRole('button', { name: 'Cancel' }).click()

  await titleBox(page).fill(`${title} renamed`)
  await publishing(page).getByRole('button', { name: 'Publish' }).click()
  await changeStatus(page, 'Unpublish')
  const undo = toasts(page).getByRole('button', { name: 'Undo' }).first()
  await expect(undo).toBeVisible()
  // Restoring the first version while the Undo is still open, then undoing, republishes the restored title.
  await page.getByRole('tab', { name: 'Versions' }).click()
  await page.getByRole('region', { name: 'Version history' }).getByRole('button').last().click()
  await page.getByRole('button', { name: 'Restore this version' }).click()
  await expect(titleBox(page)).toHaveValue(title)
  await undo.click()
  await expect(statusRow(page).getByText('Published', { exact: true })).toBeVisible()
  await page.reload()
  await adminHydrated(page)
  await expect(titleBox(page)).toHaveValue(title)
  await expect(statusRow(page).getByText('Published', { exact: true })).toBeVisible()
  await deleteOpen(page, 'post')
})

test('an Undo closes as soon as the next status change starts, and works only once', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(120_000)
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  await draftPost(page, 'tadoku', `Webv3 undo ${unique()}`, 'Undo body.')
  await expect(publishing(page).getByRole('button', { name: 'Delete post…' }), 'the saved draft is open').toBeVisible({ timeout: 15_000 })
  const undo = toasts(page).getByRole('button', { name: 'Undo' })
  const publish = () => publishing(page).getByRole('button', { name: 'Publish' }).click()
  await publish()
  await expect(undo).toBeVisible()

  let writes = 0
  let held = Promise.resolve()
  await page.route('**/_serverFn/**', async route => {
    if (route.request().method() === 'POST') {
      writes++
      await held
    }
    await route.continue()
  })
  /** Holds the one write that `change` sends until `pending` has passed. */
  const whileSaving = async (change: () => Promise<void>, pending: () => Promise<void>) => {
    let release = () => {}
    held = new Promise<void>(resolve => { release = resolve })
    writes = 0
    try {
      await change()
      await expect.poll(() => writes, 'the write is on its way').toBe(1)
      await pending()
    } finally {
      release()
    }
  }
  const undoGone = (name: string) => async () => {
    await expect(undo, `the earlier Undo is gone during ${name}`).toHaveCount(0, { timeout: 2_000 })
    await page.screenshot({ path: test.info().outputPath(`${name}-pending.png`) })
  }
  // Publishing submits the form and unpublishing changes only the status, so each has its turn.
  await whileSaving(() => changeStatus(page, 'Unpublish'), undoGone('unpublish'))
  await expect(undo).toBeVisible()
  await whileSaving(publish, undoGone('publish'))
  await expect(undo).toBeVisible()

  // The second press meets a toast that is closing.
  const form = page.getByRole('form', { name: 'Edit post' })
  await whileSaving(() => undo.dblclick(), async () => {
    await expect(form).toHaveAttribute('aria-busy', 'true')
    await expect(page.getByText('Another change is still being saved.')).toHaveCount(0)
  })
  await expect(form).toHaveAttribute('aria-busy', 'false', { timeout: 15_000 })
  await expect(statusRow(page).getByText('Draft', { exact: true })).toBeVisible()
  await expect(toasts(page).getByText('Unpublished.', { exact: true })).toBeVisible()
  expect(writes, 'the second press wrote nothing').toBe(1)
  await expect(page.getByText('Another change is still being saved.')).toHaveCount(0)
  await page.clock.install()
  await page.reload()
  await adminHydrated(page)
  await expect(statusRow(page).getByText('Draft', { exact: true })).toBeVisible()

  const post = page.url()
  await publish()
  await expect(undo).toBeVisible({ timeout: 15_000 })
  // Let Publish finish with the clock running, then keep Undo from expiring while Pages loads.
  await page.clock.pauseAt(Date.now() + 1_000)
  writes = 0
  await pressWhileClosing(undo, async () => {
    await adminSections(page).getByRole('link', { name: 'Pages' }).click()
    await expect(page.getByRole('heading', { level: 1, name: 'Pages' })).toBeVisible({ timeout: 15_000 })
    await page.clock.resume()
  })
  await page.goto(post)
  await adminHydrated(page)
  await expect(statusRow(page).getByText('Published', { exact: true })).toBeVisible()
  expect(writes, 'the late press wrote nothing').toBe(0)
  await deleteOpen(page, 'post')
  await expect(page).toHaveURL(`${webv3}/admin/posts/tadoku`, { timeout: 15_000 })
})

test('the keyboard follows publishing actions when they fail, succeed or are cancelled', async ({ adminContext }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(90_000)
  await proveBranch(adminContext)
  const page = await adminContext.newPage()
  await page.setViewportSize({ width: 1440, height: 900 })
  await draftPost(page, 'tadoku', `Webv3 focus ${unique()}`, 'Focus body.')
  const action = (name: string) => statusRow(page).getByRole('button', { name, exact: true })
  let failing = true
  await page.route('**/_serverFn/**', route => failing && isSaveRequest(route.request()) ? route.abort() : route.continue())
  await action('Schedule…').press('Enter')
  await publishAt(page).press('Escape')
  await expect(action('Schedule…')).toBeFocused()
  await page.keyboard.press('Enter')
  await action('Cancel').press('Enter')
  await expect(action('Schedule…')).toBeFocused()
  await page.keyboard.press('Enter')
  await publishAt(page).fill('2099-01-01T09:00')
  await publishAt(page).press('Enter')
  await expect(page.getByRole('alert')).toHaveText('It couldn’t be scheduled. Try again.')
  await expect(publishAt(page)).toBeFocused()
  await action('Schedule').press('Enter')
  await expect(action('Schedule')).toBeEnabled()
  await expect(action('Schedule')).toBeFocused()
  failing = false
  await page.keyboard.press('Enter')
  await expect(action('Publish now')).toBeFocused()

  // No change reaches the server. A click that leaves focus on the page, as Safari's does, moves it nowhere.
  failing = true
  await action('Publish now').blur()
  await action('Unschedule').dispatchEvent('click')
  await expect(page.getByRole('alert')).toHaveText('It couldn’t be made a draft. Try again.')
  await expect(page.locator('body')).toBeFocused()
  // An action pressed with Enter keeps the keyboard, and Enter tries again. It is enabled again once the change
  // has failed; until then the browser may not have taken focus off it yet.
  await action('Unschedule').press('Enter')
  await expect(action('Unschedule')).toBeEnabled()
  await expect(action('Unschedule')).toBeFocused()
  // A change that works replaces its action, and the keyboard moves to the new one.
  failing = false
  await page.keyboard.press('Enter')
  await expect(action('Schedule…')).toBeFocused()
  await page.keyboard.press('Enter')
  await publishAt(page).fill('2099-01-01T09:00')
  await publishAt(page).press('Enter')
  await expect(action('Publish now')).toBeFocused()
  // Publishing stamps a time ahead of the clock the editor read a second ago. A screen reader reads an action's
  // name when it takes focus, so the action already has its new name by then.
  await page.waitForTimeout(1_000)
  await page.evaluate(() => document.addEventListener('focusin', event => {
    document.body.dataset.focused = (event.target as HTMLElement).textContent ?? ''
  }))
  await action('Publish now').press('Enter')
  await expect(action('Unpublish')).toBeFocused()
  await expect(page.locator('body')).toHaveAttribute('data-focused', 'Unpublish')
  await page.keyboard.press('Enter')
  await expect(action('Schedule…')).toBeFocused()
  await publishing(page).getByRole('button', { name: 'Publish', exact: true }).press('Enter')
  await expect(publishing(page).getByRole('button', { name: 'Save changes' })).toBeFocused()
  await deleteOpen(page, 'post')
})
