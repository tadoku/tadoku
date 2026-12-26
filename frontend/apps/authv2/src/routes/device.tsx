import { createFileRoute, notFound, redirect } from '@tanstack/react-router'
import { Consent, DeviceEntry, DeviceResult, OAuthError } from '../components/Consent'
import { continuation, isCode, withReturnTo } from '../lib/identity'
import { confirmedFailure, deviceProblem, displayUserCode, getDevice } from '../lib/oauth'

const results = ['connected', 'denied', 'unchanged'] as const

/** The search parser may read a code as a number, boolean or null; anything longer than a code is dropped. */
const entered = (value: unknown) => {
  const text = typeof value === 'number' || typeof value === 'boolean' || value === null ? String(value) : value
  return typeof text === 'string' && text.length <= 32 ? text : undefined
}

/** Where a user enters the code a device sign-in shows, then allows or denies the app that asked. */
export const Route = createFileRoute('/device')({
  validateSearch: (search: Record<string, unknown>) => ({
    user_code: entered(search.user_code),
    error: isCode(search.error) ? search.error : undefined,
    result: results.find(result => result === search.result),
  }),
  loaderDeps: ({ search: { user_code } }) => ({ user_code }),
  loader: async ({ deps: { user_code }, context: { identity } }) => {
    const device = await getDevice({ data: user_code })
    if (device.status === 'hidden') throw notFound()
    if (device.status === 'login' || (identity.status === 'ready' && !identity.session.account)) {
      const here = user_code === undefined ? '/device' : `/device?${new URLSearchParams({ user_code })}`
      throw redirect({ href: withReturnTo('/login', continuation(`${identity.origin}${here}`, identity.origin)) })
    }
    return device
  },
  head: () => ({ meta: [{ title: 'Connect an app or device · Tadoku' }] }),
  component: RouteComponent,
})

function RouteComponent() {
  const device = Route.useLoaderData()
  const { user_code, error, result } = Route.useSearch()
  const { origin } = Route.useRouteContext({ select: context => context.identity })
  if (result) return <DeviceResult result={result} app={device.status === 'entry' ? device.app : undefined} />
  if (device.status === 'entry') {
    const problem = device.problem && deviceProblem(device.problem, device.wait)
    if (!problem || !confirmedFailure(error)) return <DeviceEntry entered={user_code} problem={problem} />
    if (error === 'device_code_used' || device.problem === 'device_code_used') {
      const reason = device.problem === 'device_code_used' ? 'This code has already been used.' : problem
      return <DeviceEntry entered={user_code} problem={`${reason} Trying again didn’t change the original decision.`} />
    }
    return <DeviceEntry entered={user_code} problem={`Nothing changed. ${problem}`} />
  }
  if (device.status !== 'consent') return <OAuthError code="unavailable" decided retry={`${origin}/device`} />
  const userCode = displayUserCode(user_code ?? '')
  const app = device.consent.app_name
  if (device.consent.full) return <OAuthError code="app_full" decided app={app} />
  if (error) return <OAuthError code={error} decided app={app} retry={`${origin}/device?${new URLSearchParams({ user_code: userCode })}`} />
  return <Consent consent={device.consent} userCode={userCode} />
}
