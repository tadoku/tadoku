import { createServerFn } from '@tanstack/react-start'
import { adminOnly } from './admin-access'

const cookie = 'admin_sidebar'
/** The longest lifetime browsers keep a cookie for. */
const maxAge = 400 * 86_400

/** The server's read of the cookie, for the page it renders. */
export const getSidebarCollapsed = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { getCookie } = await import('@tanstack/react-start/server')
    return getCookie(cookie) === 'collapsed'
  })

/**
 * Whether this browser collapsed the admin sidebar to its icons. The server reads the cookie for the page it renders,
 * so the frame starts at the width it keeps; in the browser the cookie is read directly.
 */
export async function readSidebarCollapsed() {
  if (typeof document === 'undefined') return getSidebarCollapsed()
  return document.cookie.split('; ').includes(`${cookie}=collapsed`)
}

/** Remembers the sidebar's state in this browser. The whole site sees it, since the admin opens from any page. */
export function storeSidebarCollapsed(collapsed: boolean) {
  document.cookie = `${cookie}=${collapsed ? 'collapsed' : 'expanded'}; path=/; max-age=${maxAge}; samesite=lax; secure`
}
