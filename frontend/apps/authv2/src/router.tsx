import { createRouter } from '@tanstack/react-router'
import { focusPageHeading } from './lib/focus'
import { routeTree } from './routeTree.gen'

export function getRouter() {
  const router = createRouter({
    routeTree,
    defaultPreload: 'intent',
    scrollRestoration: true,
  })
  if (typeof document !== 'undefined') router.subscribe('onResolved', ({ fromLocation, pathChanged }) => {
    // oxlint-disable-next-line paper/no-effect -- Wait for the new page to paint and its controls to take focus.
    if (fromLocation && pathChanged) requestAnimationFrame(() => setTimeout(focusPageHeading, 0, { preventScroll: true }))
  })
  return router
}

declare module '@tanstack/react-router' {
  interface Register {
    router: ReturnType<typeof getRouter>
  }
}
