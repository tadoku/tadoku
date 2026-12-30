import { createRootRouteWithContext, HeadContent, Scripts, ScriptOnce } from '@tanstack/react-router'
import type { QueryClient } from '@tanstack/react-query'
import type { ReactNode } from 'react'
import { AppShell } from '../components/AppShell'
import { ErrorView, NotFoundView, PendingView } from '../components/StatusViews'
import { getPageUrls } from '../lib/links'
import { announcementsQuery } from '../lib/content'
import { viewerQueryOptions } from '../lib/session'
import { assetRecoveryScript, bodyClassName, cn, documentClassName, themeBootScript, ToastProvider } from 'paper-ui'
import '../styles.css'
import merriweather700 from 'paper-ui/assets/fonts/merriweather-700-latin.woff2?url'
import openSans400 from 'paper-ui/assets/fonts/open-sans-400-latin.woff2?url'
import openSans600 from 'paper-ui/assets/fonts/open-sans-600-latin.woff2?url'
import openSans700 from 'paper-ui/assets/fonts/open-sans-700-latin.woff2?url'

const recoverPage = assetRecoveryScript(() => {
  return ![...new URLSearchParams(location.search).keys()].some(name => /token|code|ticket/i.test(name))
})

export const Route = createRootRouteWithContext<{ queryClient: QueryClient }>()({
  loader: async ({ context, location }) => {
    const [urls] = await Promise.all([
      getPageUrls(),
      context.queryClient.ensureQueryData(viewerQueryOptions()),
      // The admin frame shows no announcements.
      location.pathname.startsWith('/admin') ? undefined : context.queryClient.prefetchQuery(announcementsQuery()),
    ])
    return urls
  },
  staleTime: Infinity,
  // The canonical URL is on the web host, without the query or fragment, so every host and share link points at one page.
  head: ({ loaderData, matches }) => {
    const canonical = loaderData && `${loaderData.webUrl}${matches[matches.length - 1]?.pathname ?? '/'}`
    return {
      meta: [
        { title: 'Tadoku' },
        ...(canonical ? [{ property: 'og:site_name', content: 'Tadoku' }, { property: 'og:url', content: canonical }] : []),
      ],
      links: [
        ...(canonical ? [{ rel: 'canonical', href: canonical }] : []),
        // `public/favicon.svg` switches its fill with the visitor's appearance; the PNG and `/favicon.ico` are for browsers
        // without SVG icons. All are drawn from paper-ui's brand `favicon` sources.
        { rel: 'icon', type: 'image/svg+xml', href: '/favicon.svg' },
        { rel: 'icon', type: 'image/png', sizes: '48x48', href: '/favicon.png' },
        { rel: 'apple-touch-icon', href: '/apple-touch-icon.png' },
        { rel: 'manifest', href: '/site.webmanifest' },
        // Every page sets Latin text in all four faces; loading them with the document keeps text from reflowing on swap.
        ...[merriweather700, openSans400, openSans600, openSans700].map(href =>
          ({ rel: 'preload', as: 'font', type: 'font/woff2', href, crossOrigin: 'anonymous' as const })),
      ],
    }
  },
  // Pages render inside their layout route's shell; a path no layout matches, or a failure of this route's own
  // loader, renders here, so these views bring the site shell themselves.
  notFoundComponent: () => <AppShell><NotFoundView /></AppShell>,
  errorComponent: props => <AppShell><ErrorView {...props} /></AppShell>,
  pendingComponent: () => <AppShell><PendingView /></AppShell>,
  shellComponent: RootDocument,
})

function RootDocument({ children }: { children: ReactNode }) {
  return (
    // Log in and Sign up can wrap onto two rows on phones.
    <html lang="en" className={cn(documentClassName, 'scroll-pt-admin-header max-sm:scroll-pt-wrapped-header')} suppressHydrationWarning>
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
