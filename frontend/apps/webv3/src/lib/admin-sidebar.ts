import { createServerFn } from '@tanstack/react-start'
import { adminOnly } from './admin-access'

const cookie = 'admin_sidebar'
/** The longest lifetime browsers keep a cookie for. */
const maxAge = 400 * 86_400

/**
 * Whether this browser collapsed the admin sidebar to its icons, read from its cookie so the server renders the frame
 * at the width it will keep.
 */
export const getSidebarCollapsed = createServerFn({ method: 'GET' })
  .middleware([adminOnly])
  .handler(async () => {
    const { getCookie } = await import('@tanstack/react-start/server')
    return getCookie(cookie) === 'collapsed'
  })

/** Remembers the sidebar's state in this browser for the next page the server renders. */
export function storeSidebarCollapsed(collapsed: boolean) {
  document.cookie = `${cookie}=${collapsed ? 'collapsed' : 'expanded'}; path=/admin; max-age=${maxAge}; samesite=lax; secure`
}
