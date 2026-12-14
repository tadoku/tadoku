import type { Cookie, Page, Request } from '@playwright/test'
import { expect, viewerRead } from './logging-fixtures'

/**
 * Watches a page's viewer reads from now on, for a journey whose session changes under an open admin page. `switchTo`
 * waits until no read is in flight, so none sent as the earlier account answers after the change, then signs in as
 * `cookies`. `checksBefore` lists the viewer reads sent after the change and before the first request `isTarget` matches.
 */
export function sessionChange(page: Page) {
  const inFlight = new Set<Request>()
  const sent: string[] = []
  let switched = false
  page.on('request', request => {
    if (viewerRead(request.url())) inFlight.add(request)
    if (switched) sent.push(request.url())
  })
  page.on('requestfinished', request => inFlight.delete(request))
  page.on('requestfailed', request => inFlight.delete(request))

  return {
    async switchTo(cookies: Cookie[]) {
      await expect.poll(() => inFlight.size, { message: 'no viewer read is in flight' }).toBe(0)
      await page.context().addCookies(cookies)
      switched = true
    },
    checksBefore(isTarget: (url: string) => boolean) {
      const target = sent.findIndex(isTarget)
      return (target < 0 ? sent : sent.slice(0, target)).filter(viewerRead)
    },
  }
}
