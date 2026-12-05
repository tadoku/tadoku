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
    return getCookie(cookie) !== 'expanded'
  })

/** The cookie as the browser holds it, or undefined on the server. Collapsed until this browser expands it. */
const browserCollapsed = () =>
  typeof document === 'undefined' ? undefined : !document.cookie.split('; ').includes(`${cookie}=expanded`)

/**
 * Whether the admin sidebar shows only its icons, as it does until this browser expands it, for the admin route's loader. The server reads the
 * cookie for the page it renders, so the frame starts at the width it keeps.
 */
export async function readSidebarCollapsed() {
  return browserCollapsed() ?? getSidebarCollapsed()
}

/**
 * The sidebar's state when the admin shell mounts. A loader's cached answer can predate the last toggle, so the
 * browser reads the cookie, which the server read too, and only the server's render uses `loaded`.
 */
export const initialSidebarCollapsed = (loaded: boolean) => browserCollapsed() ?? loaded

/** Remembers the sidebar's state in this browser. The whole site sees it, since the admin opens from any page. */
export function storeSidebarCollapsed(collapsed: boolean) {
  document.cookie = `${cookie}=${collapsed ? 'collapsed' : 'expanded'}; path=/; max-age=${maxAge}; samesite=lax; secure`
}
