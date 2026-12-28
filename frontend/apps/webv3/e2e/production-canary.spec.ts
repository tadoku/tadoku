import { contestRows, expect, reader, saveButton, signIn, test, webv3 } from './logging-fixtures'

/**
 * The journey `.github/workflows/webv3-production-canary.yaml` runs against production. The account may hold real data,
 * so it loads pages only: from its first request, any write other than the login itself is refused and fails the run.
 */
test('a signed-in member loads home, a contest, their profile and the log form without writing', async ({ context, page }) => {
  test.skip(!webv3 || !reader.email, 'Set WEBV3_BASE_URL and the canary account')
  test.setTimeout(60_000)
  const writes: string[] = []
  await context.route('**/*', (route, request) => {
    if (['GET', 'HEAD', 'OPTIONS'].includes(request.method())) return route.continue()
    if (request.method() === 'POST' && /\/(actions|identity)\/login$/.test(new URL(request.url()).pathname)) return route.continue()
    const { pathname } = new URL(request.url())
    // An error report is refused with the other writes, so name the error here: no server logs it. The run's log is
    // public, so words that could hold an address's query or an email address are left out, as the server does.
    // Matched rather than parsed: a body that isn't JSON must not keep the request from being refused.
    const [, kind, message] = /^\{"kind":"(\w+)","message":"((?:[^"\\]|\\.)*)"/.exec(pathname === '/client-error' ? request.postData() ?? '' : '') ?? []
    const report = kind ? ` ${kind}: ${message.replace(/\S*[?#@]\S*/g, '…')}` : ''
    writes.push(`${request.method()} ${pathname}${report}`)
    return route.abort()
  })
  await signIn(page)
  const origin = new URL(webv3!).origin
  const visited: string[] = []
  page.on('framenavigated', frame => {
    if (frame === page.mainFrame()) visited.push(frame.url())
  })
  const banner = page.getByRole('banner')

  await page.goto('/')
  await expect(banner.getByRole('link', { name: 'Log activity', exact: true })).toBeVisible()
  await expect(page.getByRole('heading', { level: 2, name: 'Your contests', exact: true })).toBeVisible()
  // The account menu stays disabled until hydration, so a page that fails to hydrate stops here.
  const menu = banner.locator('[aria-haspopup="menu"]')
  await expect(menu).toBeEnabled()

  await banner.getByRole('link', { name: 'Contests', exact: true }).click()
  await expect(page).toHaveURL(/\/contests\/official\/1$/)
  const contest = contestRows(page).first().getByRole('link').first()
  const title = (await contest.textContent())!
  await contest.click()
  await expect(page).toHaveURL(/\/contests\/[a-f0-9-]{36}\/leaderboard\/1$/)
  await expect(page.getByRole('heading', { level: 1, name: title })).toBeVisible()

  const name = (await menu.getAttribute('aria-label'))!
  await menu.click()
  await page.getByRole('menu').evaluate(element =>
    Promise.all(element.getAnimations({ subtree: true }).map(animation => animation.finished)))
  await page.getByRole('menuitem', { name: 'Profile', exact: true }).click()
  await expect(menu).toHaveAttribute('aria-expanded', 'false')
  await expect(page).toHaveURL(/\/profile\/[a-f0-9-]{36}\/statistics$/)
  await expect(page.getByRole('heading', { level: 1, name })).toBeVisible()

  await banner.getByRole('link', { name: 'Log activity', exact: true }).click()
  await expect(page).toHaveURL(/\/logs\/new$/)
  await expect(saveButton(page)).toBeEnabled({ timeout: 15_000 })

  expect(writes).toEqual([])
  expect(visited.filter(url => new URL(url).origin !== origin)).toEqual([])
})
