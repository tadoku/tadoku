import App, { AppProps } from 'next/app'
import { NextPage } from 'next'
import { ReactElement, ReactNode, useState } from 'react'
import { Atom, Provider } from 'jotai'
import {
  AppContextWithSession,
  sessionAtom,
  useUserRole,
} from '@app/common/session'
import { Account, readIdentitySession } from 'ui/identity'
import { SessionUnavailable } from 'ui/components/SessionUnavailable'
import { ToastContainer } from 'ui/components/toasts'
import 'ui/styles/globals.css'
import Navigation from '@app/ui/Navigation'
import AnnouncementBanner from '@app/ui/AnnouncementBanner'
import BannedScreen from '@app/ui/BannedScreen'
import { QueryCache, QueryClient, QueryClientProvider } from '@tanstack/react-query'
import Head from 'next/head'
import Footer from '@app/ui/Footer'
import { Settings } from 'luxon'
import {
  defaultFeatureFlagDecisions,
  FeatureFlagDecisions,
} from '@app/feature-flags/registry'
import {
  FeatureFlagRefresh,
  featureFlagDecisionsAtom,
} from '@app/feature-flags/client'
import {
  bootstrapFeatureFlagDecisions,
  webv3RedirectLocation,
} from '@app/feature-flags/bootstrap'
import { AppUrls, AppUrlsProvider, appUrlsForHost, serverApiEndpointForHost } from 'ui/app-urls'

// Default timezone for app
Settings.defaultZone = 'utc'

interface Props {
  appUrls: AppUrls
  session: Account | undefined
  sessionUnavailable: boolean
  featureFlags: FeatureFlagDecisions
}

export type NextPageWithLayout<P = {}, IP = P> = NextPage<P, IP> & {
  getLayout?: (page: ReactElement) => ReactNode
}

type AppPropsWithLayout = AppProps<Props> & {
  Component: NextPageWithLayout<Props>
}

const createInitialValues = () => {
  const initialValues: (readonly [Atom<unknown>, unknown])[] = []
  const get = () => initialValues
  const set = function <Value>(anAtom: Atom<Value>, value: Value) {
    initialValues.push([anAtom, value])
  }
  return { get, set }
}

const AppContent = ({ children }: { children: ReactNode }) => {
  const role = useUserRole()

  if (role === 'banned') {
    return <BannedScreen />
  }

  return <>{children}</>
}

const MyApp = ({ Component, pageProps }: AppPropsWithLayout) => {
  const [sessionExpired, setSessionExpired] = useState(false)
  const [queryClient] = useState(() => new QueryClient({
    defaultOptions: {
      queries: {
        retry: (count, error) => (error as Error).message !== '401' && count < 3,
      },
    },
    queryCache: new QueryCache({
      onError: error => {
        if ((error as Error).message === '401') setSessionExpired(true)
      },
    }),
  }))
  const initialState = pageProps
  const { get: getInitialValues, set: setInitialValues } = createInitialValues()

  setInitialValues(sessionAtom, initialState.session)
  setInitialValues(
    featureFlagDecisionsAtom,
    initialState.featureFlags ?? defaultFeatureFlagDecisions,
  )

  const getLayout = Component.getLayout ?? (page => page)

  return (
    <AppUrlsProvider urls={pageProps.appUrls}>
      <Provider key={initialState.session?.id ?? 'guest'} initialValues={getInitialValues()}>
        <QueryClientProvider client={queryClient}>
          <Head>
            <title>Tadoku</title>
            <link
              href="/favicon.png"
              rel="shortcut icon"
              media="(prefers-color-scheme: light)"
            />
            <link
              href="/favicon-dark.png"
              rel="shortcut icon"
              media="(prefers-color-scheme: dark)"
            />
          </Head>
          <FeatureFlagRefresh>
            <AppContent>
              <div className="min-h-screen flex flex-col">
                <Navigation />
                <div className="p-4 md:px-8 md:pb-8 md:pt-4 mx-auto w-full max-w-7xl mb-auto">
                  <AnnouncementBanner />
                  {sessionExpired || pageProps.sessionUnavailable
                    ? <SessionUnavailable />
                    : getLayout(<Component {...pageProps} />)}
                </div>
                <Footer />
              </div>
            </AppContent>
            <ToastContainer />
          </FeatureFlagRefresh>
        </QueryClientProvider>
      </Provider>
    </AppUrlsProvider>
  )
}

MyApp.getInitialProps = async (ctx: AppContextWithSession) => {
  ctx.ctx.res?.setHeader('Cache-Control', 'private, no-store')
  const cookie = ctx.ctx.req?.headers.cookie
  const host = ctx.ctx.req?.headers.host ?? (typeof window === 'undefined' ? undefined : window.location.host)
  const identity = await readIdentitySession(host, ctx.ctx.req?.headers)
  ctx.ctx.session = identity?.account ?? undefined

  const initialAppProps = await App.getInitialProps(ctx)
  initialAppProps.pageProps.session = ctx.ctx.session
  initialAppProps.pageProps.sessionUnavailable = !identity
  initialAppProps.pageProps.appUrls = appUrlsForHost(host)
  initialAppProps.pageProps.featureFlags = { ...defaultFeatureFlagDecisions }

  initialAppProps.pageProps.featureFlags = await bootstrapFeatureFlagDecisions(
    ctx.ctx.session,
    cookie,
    typeof window === 'undefined',
    // oxlint-disable-next-line tadoku/no-raw-api-call -- Webv2's feature-flag bootstrap predates the generated client; webv2 is legacy and not migrated.
    fetch,
    3_000,
    serverApiEndpointForHost(host),
    ctx.ctx.req?.headers['x-dev-branch'],
  )

  const location = webv3RedirectLocation(
    initialAppProps.pageProps.featureFlags,
    ctx.ctx.pathname,
    ctx.ctx.req?.url,
    host,
  )
  if (location) ctx.ctx.res?.writeHead(302, { Location: location }).end()

  return initialAppProps
}

export default MyApp
