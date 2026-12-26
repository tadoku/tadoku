/** A disappearing control leaves focus on the body. Keep any focus the new page has already set. */
export function focusPageHeading(options?: FocusOptions) {
  if (document.activeElement !== document.body) return
  const heading = document.querySelector<HTMLElement>('main h1')
  if (!heading) return
  if (!heading.hasAttribute('tabindex')) heading.tabIndex = -1
  heading.focus(options)
}
