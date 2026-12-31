export const routeAnnouncerId = 'route-announcer'

/** `retried` is the Try again button that reloaded the page in place, when one did. */
export function scheduleArrival(retried?: Element, heading = 'main h1') {
  // oxlint-disable-next-line paper/no-effect -- Defer focus and announcement until the resolved route has painted.
  requestAnimationFrame(() => setTimeout(() => arrive(retried, heading)))
}

/**
 * Focuses the heading after navigation or retry, falling back to main when there is no heading. Announces the
 * page title, as a full page load would for keyboard and screen reader users. The first load keeps the browser's focus,
 * and so does a control inside `data-keeps-focus` that stays on the page, such as a leaderboard's Filters trigger.
 * A retry also leaves focus wherever the reader moved it while the page loaded, such as the open phone menu.
 */
function arrive(retried: Element | undefined, heading: string) {
  const target = document.querySelector<HTMLElement>(heading) ?? document.querySelector<HTMLElement>('main')
  if (target && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  const active = document.activeElement
  const moved = retried && active && active !== retried && active !== document.body
  // The account menu renders outside the header. The phone menu keeps focus only on retry, so Back still closes it.
  const menu = document.querySelector('header nav button[aria-expanded="true"]')
  const keepMenu = menu && (retried || menu.getAttribute('aria-haspopup') === 'menu')
  if (!moved && !keepMenu && !active?.closest('[data-keeps-focus]')) target?.focus({ preventScroll: true })
  const announcer = document.getElementById(routeAnnouncerId)
  if (announcer) announcer.textContent = document.title
}
