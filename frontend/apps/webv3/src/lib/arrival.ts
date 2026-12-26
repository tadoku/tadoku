export const routeAnnouncerId = 'route-announcer'

export function scheduleArrival() {
  // oxlint-disable-next-line paper/no-effect -- Defer focus and announcement until the resolved route has painted.
  requestAnimationFrame(() => setTimeout(arrive))
}

/**
 * Focuses the heading after navigation or retry, falling back to main when there is no heading. Announces the
 * page title, as a full page load would for keyboard and screen reader users. The first load keeps the browser's focus,
 * and so does a control inside `data-keeps-focus` that stays on the page, such as a leaderboard's Filters trigger.
 */
function arrive() {
  const target = document.querySelector<HTMLElement>('main h1') ?? document.querySelector<HTMLElement>('main')
  if (target && !target.hasAttribute('tabindex')) target.setAttribute('tabindex', '-1')
  if (!document.activeElement?.closest('[data-keeps-focus]')) target?.focus({ preventScroll: true })
  const announcer = document.getElementById(routeAnnouncerId)
  if (announcer) announcer.textContent = document.title
}
