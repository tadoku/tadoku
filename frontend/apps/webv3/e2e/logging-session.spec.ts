import type { Cookie, Page } from '@playwright/test'
import {
  createLog,
  accountId,
  activityEntries,
  admin,
  api,
  authenticate,
  branch,
  expect,
  expectDraftKept,
  fillDraft,
  isSaveRequest,
  logOut,
  logsDescribed,
  openForm,
  reader,
  saveButton,
  logFormAlert,
  sessionCookie,
  logDescription,
  signIn,
  test,
  webv3,
} from './logging-fixtures'

const header = (page: Page) => page.getByRole('navigation', { name: 'Main navigation' })

/** Switches the page's context to Dev Admin's stored session, which spends no login, and waits for the form. */
async function becomeAdmin(page: Page, cookies: Cookie[]) {
  await page.context().addCookies(cookies)
  await openForm(page)
}

test('an interrupted save leaves focus on Cancel when the learner has moved there', async ({ returningLearner }) => {
  const page = await returningLearner.context.newPage()
  await openForm(page)
  await fillNewDraft(page, '12', 'Pending save')
  let release!: () => void
  const pending = new Promise<void>(resolve => { release = resolve })
  await page.route('**/*', async route => {
    if (!isSaveRequest(route.request())) return route.continue()
    await pending
    await route.abort()
  })
  const saving = page.waitForRequest(isSaveRequest)
  await saveButton(page).press('Enter')
  await saving
  const cancel = page.getByRole('link', { name: 'Cancel', exact: true })
  await page.keyboard.press('Tab')
  await expect(cancel).toBeFocused()
  release()
  await expect(logFormAlert(page)).toContainText(/check your activity/i)
  await expect(cancel).toBeFocused()
})

test('an unknown save failure keeps the draft and links to the learner’s activity', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development fixture credentials')
  const owner = await accountId(readerContext)
  await openForm(page)
  await fillNewDraft(page, '12', 'The moonlit garden')
  await readerContext.addCookies([{ ...await sessionCookie(readerContext), value: 'expired' }])
  await page.route('**/_serverFn/**', async route => {
    if (!isSaveRequest(route.request())) return route.continue()
    const response = await route.fetch()
    const body = await response.text()
    expect(body).toContain('"signed-out"')
    await route.fulfill({ response, body: body.replace('"signed-out"', '"new-server-reason"') })
  })

  await saveButton(page).click()
  const alert = logFormAlert(page)
  await expect(alert).toContainText('We could not confirm whether your activity was saved.')
  await expectDraftKept(page, '12', 'The moonlit garden')
  await expect(alert.getByRole('link', { name: 'Check your activity' })).toHaveAttribute('href', `/profile/${owner}/updates/1`)
})

test('expired session keeps draft, rejects save and recovers through authv2 login', async ({ page, readerContext }) => {
  test.skip(!webv3 || !reader.email, 'Set development fixture credentials')
  const description = `expired-session-${Date.now()}`
  await openForm(page)
  await fillDraft(page, '4', description)
  await readerContext.addCookies([{ ...await sessionCookie(readerContext), value: 'expired' }])

  await saveButton(page).click()
  await expect(logFormAlert(page)).toContainText('Your session ended')
  await expectDraftKept(page, '4', description)

  const opened = readerContext.waitForEvent('page')
  await page.getByRole('link', { name: 'Log in in a new tab', exact: true }).click()
  const login = await opened
  await authenticate(login)
  await expect(saveButton(login)).toBeEnabled()
  await login.close()

  await page.bringToFront()
  await createLog(page)
  await expect(logDescription(page)).toHaveText(description)
})

test('server function rejects foreign and absent Origin without creating activity', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development fixture credentials')
  const description = `csrf-check-${Date.now()}`
  await openForm(page)
  await fillDraft(page, '5', description)

  // Replay the browser's save with a foreign Origin and with none, then drop the original request.
  let refused = 0
  await page.route('**/*', async route => {
    const request = route.request()
    if (!isSaveRequest(request)) return route.continue()
    const attempts: Record<string, string>[] = [
      { Origin: 'https://evil.tadoku.lab', 'Sec-Fetch-Site': 'same-site' },
      { 'Sec-Fetch-Site': 'same-origin' },
    ]
    for (const headers of attempts) {
      const response = await readerContext.request.post(request.url(), {
        data: request.postData()!,
        headers: { 'Content-Type': request.headers()['content-type'], ...headers },
      })
      expect(response.status()).toBe(403)
      refused++
    }
    await route.abort()
  })

  await saveButton(page).click()
  await expect(logFormAlert(page)).toContainText('could not confirm')
  expect(refused).toBe(2)
  expect(await logsDescribed(readerContext, await accountId(readerContext), description)).toHaveLength(0)
})

/** Lets the next save reach the server, then drops its answer, as a connection lost in between does. */
async function loseNextSaveAnswer(page: Page) {
  let lost = false
  await page.route('**/*', async route => {
    if (lost || !isSaveRequest(route.request())) return route.continue()
    lost = true
    expect((await route.fetch()).ok()).toBe(true)
    await route.abort()
  })
}

/** The owner's activity entries with this description, on their activity page in a tab beside the draft. */
async function activityDescribed(activity: Page, owner: string, description: string) {
  await activity.goto(`/profile/${owner}/updates`)
  return activityEntries(activity).filter({ hasText: description })
}

/** Fills a draft that names its language, so it does not depend on the account's last log to preselect one. */
async function fillNewDraft(page: Page, amount: string, description: string) {
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await fillDraft(page, amount, description)
}

test('saving again after a lost answer keeps one log', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development fixture credentials')
  const description = `lost-answer-${Date.now()}`
  const owner = await accountId(readerContext)
  const activity = await readerContext.newPage()
  await openForm(page)
  await fillNewDraft(page, '6', description)
  await loseNextSaveAnswer(page)

  await saveButton(page).click()
  await expect(logFormAlert(page)).toContainText('Saving again is safe')
  await logFormAlert(page).scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('lost-answer.png') })
  await expectDraftKept(page, '6', description)
  await expect(await activityDescribed(activity, owner, description)).toHaveCount(1)

  await createLog(page)
  await expect(logDescription(page)).toHaveText(description)
  await expect(await activityDescribed(activity, owner, description)).toHaveCount(1)
  await activity.screenshot({ path: testInfo.outputPath('saved-again.png') })

  // The next draft is its own activity, even with the same values.
  await openForm(page)
  await fillNewDraft(page, '6', description)
  await createLog(page)
  await expect(await activityDescribed(activity, owner, description)).toHaveCount(2)
})

test('a draft changed after a lost answer is not saved over the first save', async ({ page, readerContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development fixture credentials')
  const description = `lost-answer-changed-${Date.now()}`
  const owner = await accountId(readerContext)
  await openForm(page)
  await fillNewDraft(page, '6', description)
  await loseNextSaveAnswer(page)
  await saveButton(page).click()
  await expect(logFormAlert(page)).toContainText('Saving again is safe')

  await fillDraft(page, '7', description)
  await saveButton(page).click()
  await expect(logFormAlert(page)).toContainText('was already saved')
  await expect(logFormAlert(page)).toContainText('were not saved')
  await logFormAlert(page).scrollIntoViewIfNeeded()
  await page.screenshot({ path: testInfo.outputPath('already-saved.png') })
  await expectDraftKept(page, '7', description)
  const saved = await activityDescribed(await readerContext.newPage(), owner, description)
  await expect(saved).toHaveCount(1)
  await expect(saved).toContainText('6 pages')
})

test('branch-only suspension rejects an open draft and renders the suspended account state', async ({ page, readerContext, adminContext }, testInfo) => {
  test.skip(!webv3 || !api || !reader.email || !admin.email, 'Set both development fixture identities')
  await openForm(page)
  await fillDraft(page, '7', 'suspended draft stays here')
  const role = `${api}/authz/users/${await accountId(readerContext)}/role`

  // Prove the administrator's requests reach this branch before changing any role.
  const current = await adminContext.request.get(`${api}/authz/current-user/role`)
  expect(current.headers()['x-dev-selected']).toBe(branch)
  expect((await current.json()).role).toBe('admin')

  let suspended = false
  try {
    const response = await adminContext.request.put(role, {
      data: { role: 'banned', reason: 'Branch-only Webv3 verification fixture' },
    })
    suspended = response.ok()
    expect(response.status()).toBe(200)

    await saveButton(page).click()
    await expect(logFormAlert(page)).toContainText('cannot save activity')
    await expectDraftKept(page, '7', 'suspended draft stays here')
    await page.reload()
    await expect(page.getByRole('heading', { name: 'Your account is suspended' })).toBeVisible()
    await expect(page.getByRole('button', { name: 'Log out', exact: true })).toBeVisible()
    await page.screenshot({ path: testInfo.outputPath('suspended.png'), fullPage: true })
  } finally {
    if (suspended) {
      const restored = await adminContext.request.put(role, {
        data: { role: 'user', reason: 'Finish branch-only Webv3 verification fixture' },
      })
      expect(restored.status()).toBe(200)
      const own = await readerContext.request.get(`${api}/authz/current-user/role`)
      expect((await own.json()).role).toBe('user')
    }
  }
})

test('a draft cannot be saved under an account switched in another tab', async ({ page, context, loginLearner, adminCookies }, testInfo) => {
  test.skip(!admin.email, 'Set E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
  const description = `account-switch-${Date.now()}`
  await signIn(page, loginLearner)
  const learnerId = await accountId(context)
  // A newly registered stored learner has no language to preselect.
  await page.getByLabel('Language', { exact: true }).selectOption('jpn')
  await fillDraft(page, '11', description)

  const other = await context.newPage()
  await other.goto(`${webv3}/pages/manual`)
  await logOut(other, loginLearner)
  await becomeAdmin(other, adminCookies)
  const adminId = await accountId(context)

  await page.bringToFront()
  await saveButton(page).click()
  await expect(logFormAlert(page)).toContainText('different account. Nothing was saved')
  await expectDraftKept(page, '11', description)
  await expect(header(page).getByRole('button', { name: 'Dev Admin', exact: true })).toBeVisible()
  for (const userId of [learnerId, adminId]) {
    expect(await logsDescribed(context, userId, description)).toHaveLength(0)
  }
  await page.screenshot({ path: testInfo.outputPath('account-switch-blocked.png'), fullPage: true })
})

test('public activity detail still loads with an expired session cookie and has a title', async ({ page, readerContext }) => {
  test.skip(!webv3 || !api || !reader.email, 'Set development fixture credentials')
  await openForm(page)
  const description = `public-expired-${Date.now()}`
  await fillDraft(page, '2', description)
  await createLog(page)

  await readerContext.addCookies([{ ...await sessionCookie(readerContext), value: 'expired' }])
  await page.reload()
  await expect(logDescription(page)).toHaveText(description)
  await expect(page.getByRole('link', { name: 'Manage contest submissions' })).toHaveCount(0)
  await expect(page).toHaveTitle('Activity · Tadoku')
})

for (const change of ['expiry', 'account switch']) {
  test(`an anonymously opened form keeps its first signed-in draft after ${change}`, async ({ page, context, loginLearner, adminCookies }, testInfo) => {
    test.skip(!admin.email, 'Set E2E_SECOND_EMAIL and E2E_SECOND_PASSWORD')
    const description = `anonymous-entry-${change}-${Date.now()}`
    const refocusAfterViewerGoesStale = async () => {
      await page.clock.fastForward(31_000)
      await page.bringToFront()
      await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
    }

    // Open the form signed out, log in in another tab, and let this tab notice the session on refocus.
    await page.clock.install()
    await page.goto('/logs/new')
    await expect(page.getByRole('heading', { name: 'Sign in to log activity' })).toBeVisible()
    const other = await context.newPage()
    await signIn(other, loginLearner)
    await refocusAfterViewerGoesStale()
    await expect(saveButton(page)).toBeEnabled()
    await page.getByLabel('Language', { exact: true }).selectOption('jpn')
    await fillDraft(page, '13', description)

    // End or switch the session in the other tab.
    await other.bringToFront()
    await logOut(other, loginLearner)
    if (change === 'account switch') await becomeAdmin(other, adminCookies)
    await page.bringToFront()
    if (change === 'expiry') {
      await refocusAfterViewerGoesStale()
      await expect(page.getByRole('link', { name: 'Log in', exact: true }).first()).toBeVisible()
    }

    await expectDraftKept(page, '13', description)
    await saveButton(page).click()
    const refusal = change === 'expiry' ? 'Your session ended' : 'different account. Nothing was saved'
    await expect(logFormAlert(page)).toContainText(refusal)
    await expectDraftKept(page, '13', description)
    if (change === 'account switch') {
      await expect(header(page).getByRole('button', { name: 'Dev Admin', exact: true })).toBeVisible()
      await expect(page.getByRole('link', { name: 'Start a new activity for this account' })).toBeVisible()
    }
    await page.screenshot({ path: testInfo.outputPath(`anonymous-entry-${change.replace(' ', '-')}.png`), fullPage: true })
  })
}
