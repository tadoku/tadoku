import type { IdentityOAuthConsent, IdentityOAuthScope } from 'api-client'
import { Button, buttonClassName, usePaperForm } from 'paper-ui'
import { useSyncExternalStore } from 'react'
import { continuation, type Code } from '../lib/identity'
import { consentLimits, consentScopes, oauthProblem, type CodeHandOff } from '../lib/oauth'
import { useIdentity } from '../lib/session'
import { CardPage } from '../patterns/CardPage'
import { FormProblem, ReturnTo } from './AccountForm'
import { CopyButton } from './YourApps'

function Permissions({ id, title, scopes }: { readonly id: string; readonly title: string; readonly scopes: readonly IdentityOAuthScope[] }) {
  return (
    <section>
      <h2 id={id} className="mb-2 mt-0 font-body text-body leading-body font-semibold">{title}</h2>
      <ul aria-labelledby={id} className="m-0 grid gap-2 ps-5 *:leading-170">
        {scopes.flatMap(scope => [
          <li key={scope}>{consentScopes[scope]}</li>,
          ...(scope === 'logs:write' ? [<li key="contests">Choose which of your logs count toward contests you’ve joined</li>] : []),
        ])}
      </ul>
    </section>
  )
}

/**
 * Asks the signed-in user to allow or deny an app's request, listing only what the request needs: an authorize
 * request by its query string, or a device sign-in by the code the user entered, shown to compare with the device's.
 */
export function Consent({ consent, query, userCode }: {
  readonly consent: IdentityOAuthConsent
  readonly query?: string
  readonly userCode?: string
}) {
  const { origin, session } = useIdentity()
  const { app_name: app, granted_scopes: granted } = consent
  const added = consent.scopes.filter(scope => !granted.includes(scope))
  const more = granted.length > 0 && added.length > 0
  const after = [...new Set([...granted, ...consent.scopes])]
  const here = continuation(userCode ? `${origin}/device?${new URLSearchParams({ user_code: userCode })}` : `${origin}/oauth/authorize?${query}`, origin)
  return (
    <CardPage
      title={more ? `Give ${app} more access?` : `Allow ${app} to access your Tadoku account?`}
      lead={`By ${consent.owner_display_name}${consent.reviewed ? '' : ' · Not reviewed by Tadoku'}`}
    >
      <form className="mb-7 flex flex-wrap items-center gap-x-3 gap-y-1" method="post" action="/actions/logout">
        <p className="m-0">You’re logged in as {session.account?.display_name}.</p>
        <ReturnTo value={here} />
        <Button variant="ghost" type="submit">Switch account</Button>
      </form>
      {userCode ? (
        <section className="mb-7 grid gap-2 *:m-0 *:leading-170">
          <h2 className="font-body text-body font-semibold">Does {app} show this code?</h2>
          <p><code className="text-lg">{userCode}</code></p>
          <p>If the codes don’t match, choose Deny.</p>
        </section>
      ) : null}
      <div className="mb-7 grid gap-6">
        {more ? (
          <>
            <Permissions id="consent-new" title="New permissions" scopes={added} />
            <Permissions id="consent-current" title="Already allowed" scopes={granted} />
          </>
        ) : <Permissions id="consent-requested" title="Requested permissions" scopes={consent.scopes} />}
        <div className="m-0 grid gap-4 *:m-0 *:leading-170">
          {consentLimits(after).map(line => <p key={line}>{line}</p>)}
          {consent.code_page || userCode ? <p className="font-semibold">Only continue if you started this in {app}.</p> : null}
        </div>
      </div>
      <form method="post" action={userCode ? '/actions/device-decide' : '/actions/oauth-decide'} className="grid gap-5">
        {userCode ? <input type="hidden" name="user_code" value={userCode} /> : <input type="hidden" name="query" value={query} />}
        <input type="hidden" name="app_name" value={app} />
        {more ? <input type="hidden" name="more" value="1" /> : null}
        <ReturnTo value={here} />
        <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-3 *:shrink-0">
          <Button type="submit" name="allow" value="false" variant="outline">Deny</Button>
          <Button type="submit" name="allow" value="true">Allow</Button>
        </div>
        <p className="m-0 text-ui text-muted">You can remove access in <a href="/settings?tab=apps">Connected apps</a>.</p>
      </form>
    </CardPage>
  )
}

/** Where an authorize request stopped on Tadoku. It never links to the app. */
export function OAuthError({ code, decided, app, retry }: {
  readonly code?: Code
  readonly decided: boolean
  readonly app?: string
  readonly retry?: string
}) {
  const problem = oauthProblem(code, decided, app)
  return (
    <CardPage title={problem.message}>
      <div className="flex flex-wrap gap-x-5 gap-y-3 *:shrink-0">
        {retry && problem.retry ? <a className={buttonClassName()} href={retry}>Try again</a> : null}
        <a className={buttonClassName({ variant: 'outline' })} href="/">Go to your account</a>
      </div>
    </CardPage>
  )
}

const remaining = (left: number) => `${Math.floor(left / 60_000)}:${String(Math.floor(left / 1000) % 60).padStart(2, '0')}`

let elapsed: number | undefined

function tick(update: () => void) {
  elapsed = undefined
  const start = performance.now()
  // oxlint-disable-next-line paper/no-effect -- Counts down the code's remaining time once a second while the page is open.
  const timer = setInterval(() => {
    elapsed = performance.now() - start
    update()
  }, 1000)
  return () => clearInterval(timer)
}

const readElapsed = () => elapsed

/**
 * The server's time of the page's read, advanced by the time the browser has counted since, so a device clock that is
 * off doesn't change how long the code has left.
 */
const useNow = (readAt: number) => readAt + (useSyncExternalStore(tick, readElapsed, () => undefined) ?? 0)

/**
 * The code-page redirect target: the code to paste into the app that asked, or the denial. The approval's hand-off
 * names the app and counts down the code's 5 minutes; without it the page still shows the code.
 */
export function CodePage({ code, error, handOff, readAt }: {
  readonly code?: string
  readonly error?: string
  readonly handOff: CodeHandOff | null
  readonly readAt: number
}) {
  const now = useNow(readAt)
  const app = handOff?.app || 'this app'
  if (error === 'access_denied') {
    const title = handOff?.more
      ? `You didn’t give ${app} any new permissions. Its existing access hasn’t changed.`
      : `You denied access to ${app}.`
    return <CardPage title={title} lead="You can close this tab." />
  }
  if (error || !code) return <OAuthError decided={false} />
  const left = handOff ? handOff.expires_at - now : undefined
  if (left !== undefined && left <= 0) {
    return (
      <CardPage title="This code has expired.">
        <p className="m-0 leading-170">Go back to {app} and start again.</p>
      </CardPage>
    )
  }
  return (
    <CardPage title={`Paste this code into ${app}`}>
      <div className="mb-7 flex flex-wrap items-center gap-3">
        <code className="min-w-0 break-all text-lg">{code}</code>
        <CopyButton value={code} label="Copy code" copied="Code copied" failed="Couldn’t copy. Select the code and copy it yourself." />
      </div>
      <div className="m-0 grid gap-4 *:m-0 *:leading-170">
        <p>Only paste this into {app}, where you started. Don’t send it to anyone.</p>
        {left !== undefined ? (
          <p>
            This code works once and expires in 5 minutes. {remaining(left)} left
          </p>
        ) : null}
      </div>
    </CardPage>
  )
}

/** The device page's entry form, a plain GET so it works before hydration, with the reason a code was refused. */
export function DeviceEntry({ entered, problem }: { readonly entered?: string; readonly problem?: string }) {
  const form = usePaperForm({ defaultValues: { user_code: entered ?? '' } })
  return (
    <CardPage title="Connect an app or device">
      <form.AppForm>
        <form method="get" action="/device" className="grid min-w-0 gap-5">
          <FormProblem problem={problem ? { code: 'unavailable', message: problem } : undefined} />
          <form.AppField name="user_code">
            {field => (
              <field.Input
                label="Code"
                hint="Enter the code from the app or device you’re connecting."
                required
                maxLength={32}
                autoComplete="off"
                autoCapitalize="characters"
                spellCheck={false}
                autoFocus
              />
            )}
          </form.AppField>
          <div className="flex flex-wrap items-center justify-end gap-x-5 gap-y-3 *:shrink-0">
            <a className={buttonClassName({ variant: 'outline' })} href="/">Cancel</a>
            <Button type="submit">Continue</Button>
          </div>
        </form>
      </form.AppForm>
    </CardPage>
  )
}

/** Where a device decision lands: the app connected, denied, or not given more. */
export function DeviceResult({ result, app = 'this app' }: { readonly result: 'connected' | 'denied' | 'unchanged'; readonly app?: string }) {
  if (result === 'connected') return <CardPage title={`You’ve connected ${app}.`} lead={`You can close this tab and go back to ${app}.`} />
  const title = result === 'unchanged'
    ? `You didn’t give ${app} any new permissions. Its existing access hasn’t changed.`
    : `You denied access to ${app}.`
  return <CardPage title={title} lead="You can close this tab." />
}
