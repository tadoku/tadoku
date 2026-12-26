/**
 * Remembers the focused control. The returned function focuses it again if focus has since fallen to the page, as it
 * does when a control is disabled while its work runs.
 */
export function rememberFocus(document: Document) {
  const focused = document.activeElement as HTMLElement | null
  return () => {
    if (focused?.isConnected && document.activeElement === document.body) focused.focus({ preventScroll: true })
  }
}
