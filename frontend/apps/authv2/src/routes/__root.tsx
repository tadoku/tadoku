import { createRootRoute, ErrorComponent, HeadContent, Outlet, ScriptOnce, Scripts } from '@tanstack/react-router'
import favicon from 'paper-ui/assets/brand/favicon.svg?url'
import type { ReactNode } from 'react'
import { Shell } from '../components/Shell'
import { NotFound, Unavailable } from '../components/StatusViews'
import { getSession } from '../lib/session'
import { assetRecoveryScript, cn, bodyClassName, documentClassName, reportRenderError, themeBootScript, ToastProvider } from 'paper-ui'
import '../styles.css'

const recoverPage = assetRecoveryScript(() => {
  if (/^\/(oauth\/|device$|actions\/)/.test(location.pathname)) return false
  return ![...new URLSearchParams(location.search).keys()].some(name => /token|code|ticket/i.test(name))
})

export const Route = createRootRoute({
  // /deleted confirms a deletion the API has already accepted, so it neither reads nor waits for the session.
  beforeLoad: async ({ location }) => ({ identity: await getSession({ data: location.pathname !== '/deleted' }) }),
  head: () => ({
    meta: [{ title: 'Account · Tadoku' }, { name: 'robots', content: 'noindex, nofollow' }],
    links: [{ rel: 'icon', type: 'image/svg+xml', href: favicon }],
  }),
  component: AccountLayout,
  shellComponent: RootDocument,
  notFoundComponent: NotFound,
  errorComponent: ErrorComponent,
  onCatch: reportRenderError,
})

function AccountLayout() {
  const { identity } = Route.useRouteContext()
  return <Shell identity={identity}>{identity.status === 'unavailable' ? <Unavailable /> : <Outlet />}</Shell>
}

// Account pages colour every plain link; :where() has no specificity, so Paper's buttons keep their own colours.
function RootDocument({ children }: { children: ReactNode }) {
  return (
    <html lang="en" className={cn(documentClassName, 'scroll-pt-admin-header [:where(&_a)]:text-link')} suppressHydrationWarning>
      <head>
        <meta charSet="utf-8" />
        <meta name="viewport" content="width=device-width, initial-scale=1, viewport-fit=cover" />
        <ScriptOnce>{recoverPage}</ScriptOnce>
        <ScriptOnce>{themeBootScript}</ScriptOnce>
        <HeadContent />
      </head>
      <body className={bodyClassName}>
        <ToastProvider>{children}</ToastProvider>
        <Scripts />
      </body>
    </html>
  )
}
