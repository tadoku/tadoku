import { adminHydrated, userRows, account, access, tab, audit, auditFilters, auditEntries } from './admin-user-audit-helpers'
import { expectDeletedUserReadOnly } from './admin-deleted-user'
import { accountId, admin, api, branch, expect, test, webv3 } from './logging-fixtures'

test('a ban needs a reason, lifting it restores the site and the Audit log tab lists both, a rename shows everywhere and is audited, then deleting the account refuses another address, needs a reason and files it, and the deleted account opens read-only without the old names', async ({ adminContext, learner }) => {
  test.skip(!webv3 || !api || !admin.email, 'Set development fixture credentials')
  test.setTimeout(120_000)
  // Prove the administrator's requests reach this branch's tenant before changing a role.
  expect((await adminContext.request.get(`${api}/authz/current-user/role`)).headers()['x-dev-selected']).toBe(branch)
  const page = await adminContext.newPage()
  await page.goto(`/admin/users/${learner.id}?q=${encodeURIComponent(learner.email)}`)
  await adminHydrated(page)
  await expect(page.getByRole('heading', { level: 1, name: learner.name })).toBeVisible()

  // The new account has no logs yet: its Logs tab says so, beside the same inspector.
  await tab(page, 'Logs').click()
  await expect(page.getByRole('region', { name: 'Logs' }).getByRole('heading', { level: 3, name: 'No logs yet.' })).toBeVisible()
  // Nor contests under either filter.
  await tab(page, 'Contests').click()
  const contests = page.getByRole('region', { name: 'Contests' })
  await expect(contests.getByRole('heading', { level: 3, name: 'Hasn’t joined a contest.' })).toBeVisible()
  await contests.getByRole('link', { name: 'Organizing · 0' }).click()
  await expect(contests.getByRole('heading', { level: 3, name: 'Doesn’t organize any contests.' })).toBeVisible()
  // Nor any audit events, whichever filter is open.
  await tab(page, 'Audit log').click()
  await expect(auditFilters(page).getByRole('link')).toHaveText(['All · 0', 'Bans · 0', 'Deletion · 0'])
  await expect(audit(page).getByRole('heading', { level: 3, name: 'No events.' })).toBeVisible()
  await auditFilters(page).getByRole('link', { name: 'Bans · 0' }).click()
  await expect(audit(page).getByRole('heading', { level: 3, name: 'No bans or unbans.' })).toBeVisible()
  await tab(page, 'Contests').click()

  await access(page).getByRole('button', { name: 'Ban…' }).click()
  const ban = page.getByRole('dialog', { name: `Ban ${learner.name}?` })
  await expect(ban.getByText('They are signed out and can’t use Tadoku until the ban is lifted.')).toBeVisible()
  await expect(ban.getByRole('textbox', { name: 'Reason' })).toBeFocused()
  await expect(ban.getByRole('textbox', { name: 'Reason' })).toHaveAccessibleDescription('They are signed out and can’t use Tadoku until the ban is lifted. Kept in the audit log.')
  await expect(ban.getByRole('button', { name: 'Cancel' })).toHaveAccessibleDescription('They are signed out and can’t use Tadoku until the ban is lifted.')
  await expect(ban.getByText('Kept in the audit log.')).toBeVisible()
  await ban.getByRole('button', { name: 'Ban user' }).click()
  await expect(ban.getByText('Enter a reason.')).toBeVisible()
  await expect(ban.getByRole('textbox', { name: 'Reason' })).toHaveAccessibleDescription('They are signed out and can’t use Tadoku until the ban is lifted. Kept in the audit log. Enter a reason.')
  await ban.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: ban a disposable account')
  await ban.getByRole('button', { name: 'Ban user' }).click()
  await expect(ban).toBeHidden()
  await expect(access(page).getByText('Banned', { exact: true })).toBeVisible()
  await expect(userRows(page).first().getByText('Banned', { exact: true })).toBeVisible()

  const learnerPage = await learner.context.newPage()
  await learnerPage.goto('/')
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toBeVisible()

  // The Audit log tab, read before the ban, lists it without a reload.
  const adminId = await accountId(adminContext)
  await tab(page, 'Audit log').click()
  await expect(auditFilters(page).getByRole('link')).toHaveText(['All · 1', 'Bans · 1', 'Deletion · 0'])
  await expect(auditEntries(page)).toHaveCount(1)

  // Lifting the ban from the inspector beside the open tab adds it above the ban.
  await access(page).getByRole('button', { name: 'Unban…' }).click()
  const unban = page.getByRole('dialog', { name: `Unban ${learner.name}?` })
  await expect(unban.getByRole('textbox', { name: 'Reason' })).toBeFocused()
  await expect(unban.getByRole('textbox', { name: 'Reason' })).toHaveAccessibleDescription('They can sign in and use Tadoku again. Kept in the audit log.')
  await expect(unban.getByRole('button', { name: 'Cancel' })).toHaveAccessibleDescription('They can sign in and use Tadoku again.')
  await unban.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: lift the ban')
  await unban.getByRole('button', { name: 'Unban user' }).click()
  await expect(unban).toBeHidden()
  await expect(access(page).getByText('Active', { exact: true })).toBeVisible()
  await expect(userRows(page).first().getByText('Banned', { exact: true })).toHaveCount(0)
  await expect(auditFilters(page).getByRole('link')).toHaveText(['All · 2', 'Bans · 2', 'Deletion · 0'])
  // Each by Dev Admin at its UTC minute, with its reason quoted, and the same after a reload.
  for (const reload of [false, true]) {
    if (reload) await page.reload()
    await expect(auditEntries(page)).toHaveCount(2)
    for (const [index, [what, reason]] of [['Unbanned', 'lift the ban'], ['Banned', 'ban a disposable account']].entries()) {
      const entry = auditEntries(page).nth(index)
      await expect(entry.getByText(what, { exact: true })).toBeVisible()
      await expect(entry.getByText(/^by Dev Admin · \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/)).toBeVisible()
      // The link keeps the list's search, as every record link does.
      await expect(entry.getByRole('link', { name: 'Dev Admin' })).toHaveAttribute('href', new RegExp(`^/admin/users/${adminId}\\?q=`))
      await expect(entry.locator('blockquote')).toHaveText(`Webv3 admin journey: ${reason}`)
    }
  }
  await expect(access(page).getByRole('button', { name: 'Ban…' })).toBeVisible()
  // On a phone the entries fit the screen.
  await page.setViewportSize({ width: 390, height: 844 })
  await expect(auditEntries(page).first()).toBeInViewport()
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth), 'the tab fits 390px').toBe(true)
  await page.setViewportSize({ width: 1280, height: 720 })
  await learnerPage.reload()
  await expect(learnerPage.getByRole('heading', { name: 'Your account is suspended' })).toHaveCount(0)
  await auditFilters(page).getByRole('link', { name: 'Deletion · 0' }).click()
  await expect(audit(page).getByRole('heading', { level: 3, name: 'No deletion requests.' })).toBeVisible()

  // Dev Admin's own log names the account it acted on and links to it.
  await page.goto(`/admin/users/${adminId}/audit?filter=bans`)
  await adminHydrated(page)
  await expect(auditEntries(page).filter({ hasText: `Unbanned ${learner.name}` }).getByRole('link', { name: learner.name }))
    .toHaveAttribute('href', `/admin/users/${learner.id}`)

  // Ten more bans and lifts make two pages, whose second survives a reload and whose end leads back to the first.
  for (let index = 0; index < 20; index++) {
    const role = index % 2 ? 'user' : 'banned'
    const response = await adminContext.request.put(`${api}/authz/users/${learner.id}/role`, { data: { role, reason: `Webv3 audit page ${index}` } })
    expect(response.ok(), await response.text()).toBe(true)
  }
  const auditPath = `/admin/users/${learner.id}/audit`
  await page.goto(`${auditPath}?filter=bans`)
  await adminHydrated(page)
  await expect(auditEntries(page)).toHaveCount(20)
  await expect(audit(page).getByText('1–20 of 22 events')).toBeVisible()
  await audit(page).getByRole('link', { name: 'Next page' }).click()
  await expect(page).toHaveURL(url => url.pathname === auditPath && url.search === '?filter=bans&tabPage=2')
  await page.reload()
  await adminHydrated(page)
  await expect(auditEntries(page)).toHaveCount(2)
  await expect(audit(page).getByText('21–22 of 22 events')).toBeVisible()
  await expect(auditFilters(page).getByRole('link', { name: 'Bans · 22' })).toHaveAttribute('aria-current', 'page')
  await page.goto(`${auditPath}?filter=bans&tabPage=3`)
  await adminHydrated(page)
  await expect(audit(page).getByRole('heading', { level: 3, name: 'This page is past the end of the audit log' })).toBeVisible()
  await expect(audit(page).getByText('This filter has 22 events.')).toBeVisible()
  await expect(auditFilters(page).getByRole('link')).toHaveText(['All · 22', 'Bans · 22', 'Deletion · 0'])
  await audit(page).getByRole('link', { name: 'Back to first page' }).click()
  await expect(page).toHaveURL(url => url.pathname === auditPath && url.search === '?filter=bans')
  await expect(auditEntries(page)).toHaveCount(20)
  // A later page of an empty filter is past the end too.
  await page.goto(`${auditPath}?filter=deletion&tabPage=2`)
  await adminHydrated(page)
  await expect(audit(page).getByText('This filter has 0 events.')).toBeVisible()
  await audit(page).getByRole('link', { name: 'Back to first page' }).click()
  await expect(page).toHaveURL(url => url.pathname === auditPath && url.search === '?filter=deletion')
  await expect(audit(page).getByRole('heading', { level: 3, name: 'No deletion requests.' })).toBeVisible()

  // An administrator replaces the name from the inspector, with an optional reason.
  const renamed = `Renamed ${learner.name.slice(-8)}`
  const nameRow = account(page).getByRole('region', { name: 'Display name' })
  await expect(nameRow).toContainText(learner.name)
  await nameRow.getByRole('button', { name: 'Rename…' }).click()
  const rename = page.getByRole('dialog', { name: `Rename ${learner.name}?` })
  await expect(rename).toHaveAccessibleDescription('The new name shows everywhere their name does, such as leaderboards and their profile.')
  const newName = rename.getByRole('textbox', { name: 'New display name' })
  await expect(newName).toHaveValue(learner.name)
  await newName.fill('\u200b\u200b')
  await rename.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(rename.getByRole('alert')).toContainText('including a visible one')
  await newName.fill(renamed)
  await rename.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: replace an inappropriate name')
  await rename.getByRole('button', { name: 'Rename', exact: true }).click()
  await expect(rename).toBeHidden()
  // The page and the open Audit log show it without a reload.
  await expect(page.getByRole('heading', { level: 1, name: renamed })).toBeVisible()
  await expect(nameRow).toContainText(renamed)
  await auditFilters(page).getByRole('link', { name: /^All · \d+$/ }).click()
  await expect(audit(page).getByText('1–20 of 23 events')).toBeVisible({ timeout: 15_000 })
  const renameEntry = auditEntries(page).first()
  await expect(renameEntry.getByText('Display name changed', { exact: true })).toBeVisible()
  await expect(renameEntry.getByText(`From ${learner.name} to ${renamed}`)).toBeVisible()
  await expect(renameEntry.getByText(/^by Dev Admin · \d{4}-\d{2}-\d{2} \d{2}:\d{2} UTC$/)).toBeVisible()
  await expect(renameEntry.locator('blockquote')).toHaveText('Webv3 admin journey: replace an inappropriate name')
  // The learner's public profile shows the new name to everyone; its read may be cached for a few seconds.
  const profilePage = await learner.context.newPage()
  await expect.poll(async () => {
    await profilePage.goto(`/profile/${learner.id}/statistics`)
    return profilePage.getByRole('heading', { level: 1 }).textContent()
  }, { timeout: 30_000 }).toBe(renamed)
  await profilePage.close()

  // The lifted ban leaves the account as new.
  await adminHydrated(page)
  await account(page).getByRole('button', { name: 'Delete account…' }).click()
  const deletion = page.getByRole('dialog', { name: `Delete ${renamed}’s account?` })
  const confirm = deletion.getByRole('button', { name: 'Delete account', exact: true })
  const email = deletion.getByRole('textbox', { name: `Type ${learner.email} to confirm` })
  await expect(email).toBeFocused()
  await expect(email).toHaveAccessibleDescription(/^The account is locked at once.*This can’t be undone\. Deleted: sign-in.*Kept: logs in finished contests.*“Deleted organizer”\.$/)
  await expect(deletion.getByRole('button', { name: 'Cancel' })).toHaveAccessibleDescription(/^The account is locked at once.*This can’t be undone\. Deleted: sign-in.*Kept: logs in finished contests.*“Deleted organizer”\.$/)
  await deletion.getByRole('textbox', { name: 'Reason' }).fill('Webv3 admin journey: delete a disposable account')
  // Leaving the empty address, which has focus on open, is not a mistake yet.
  await expect(deletion.getByText('Enter the account’s email address.')).toHaveCount(0)
  await email.fill('someone-else@example.com')
  await email.blur()
  await expect(deletion.getByText('This does not match the account’s email address.')).toBeVisible()
  await expect(confirm).toBeDisabled()
  await email.fill(` ${learner.email.toUpperCase()} `)
  await expect(confirm).toBeEnabled()
  // A reread of the account that began before the filing answers with the account as it was then.
  const accountRead = (url: URL) => url.pathname.includes('/_serverFn/') && decodeURIComponent(url.search).includes(learner.id)
    && !decodeURIComponent(url.search).includes('page')
  let readStarted!: () => void
  const started = new Promise<void>(resolve => { readStarted = resolve })
  let releaseRead!: () => void
  const held = new Promise<void>(resolve => { releaseRead = resolve })
  await page.route(accountRead, async route => {
    const before = await route.fetch()
    readStarted()
    await held
    await route.fulfill({ response: before })
  })
  // The open account goes stale, and the tab's return to focus rereads it.
  await page.clock.setSystemTime(Date.now() + 60_000)
  await page.evaluate(() => window.dispatchEvent(new Event('visibilitychange')))
  await started
  await confirm.click()
  await expect(deletion).toBeHidden()
  const locked = account(page).getByText('Deletion filed. The account is locked.')
  await expect(locked).toBeVisible()
  const lateRead = page.waitForResponse(response => accountRead(new URL(response.url())))
  releaseRead()
  await lateRead
  await page.waitForTimeout(500)
  await page.unroute(accountRead)
  // A locked account's name and access can't change, so the rename and the ban are gone with the deletion, and the late
  // read doesn't bring them back.
  await expect(locked).toBeVisible()
  await expect(nameRow).toContainText(renamed)
  await expect(account(page).getByRole('button', { name: /^(Rename|Ban|Delete account)/ })).toHaveCount(0)

  // The worker deletes a filed account within seconds; the list stops showing it once it has.
  await expect.poll(async () => {
    await page.goto(`/admin/users?q=${encodeURIComponent(learner.email)}`)
    await expect(page.getByRole('heading', { level: 1, name: 'Users' })).toBeVisible()
    return page.getByText('No users match this search.').isVisible()
  }, { timeout: 30_000 }).toBe(true)
  await expectDeletedUserReadOnly(page, adminContext, learner.id, 'Webv3 admin journey: delete a disposable account')
  // The rename stays audited, but neither name outlives the account.
  await page.goto(`${auditPath}`)
  await adminHydrated(page)
  await expect(auditEntries(page).filter({ hasText: 'Display name changed' })).toHaveCount(1)
  await expect(audit(page).getByText(renamed)).toHaveCount(0)
  await expect(audit(page).getByText(learner.name)).toHaveCount(0)
})
