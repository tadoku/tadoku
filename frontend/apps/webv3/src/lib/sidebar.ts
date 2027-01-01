import { createIsomorphicFn } from '@tanstack/react-start'
import { getCookie } from '@tanstack/react-start/server'
import type { SidebarRail } from 'paper-ui'
import { useState } from 'react'

const cookie = 'admin_sidebar'
/** The longest lifetime browsers keep a cookie for. */
const maxAge = 400 * 86_400

/** Read the same preference at render time on both sides, including after a client navigation. */
const initialSidebarCollapsed = createIsomorphicFn()
  .server(() => getCookie(cookie) !== 'expanded')
  .client(() => !document.cookie.split('; ').includes(`${cookie}=expanded`))

/** Admin and contest moderation share the browser's preferred sidebar width. */
export function useSidebarRail(): SidebarRail {
  const [collapsed, setCollapsed] = useState(initialSidebarCollapsed)
  return {
    collapsed,
    onCollapsedChange: next => {
      setCollapsed(next)
      document.cookie = `${cookie}=${next ? 'collapsed' : 'expanded'}; path=/; max-age=${maxAge}; samesite=lax; secure`
    },
  }
}
