import { Link, useNavigate, useRouter } from '@tanstack/react-router'
import type { IdentityOAuthApp, IdentityOAuthAppSecret } from 'api-client'
import { Button, Flash, SectionHeading, Surface, buttonClassName, useToast } from 'paper-ui'
import { CheckCircleIcon, ExclamationTriangleIcon, iconClassName } from 'paper-ui/icons'
import { useState, type ReactNode } from 'react'
import {
  allScopes, appsHref, clientType, connectedUsers, isActive, nativeError, scopeAccess, shortDate, statusLabels, unreviewedLimit, type AppSearch,
} from '../lib/oauth'
import { useIdentity } from '../lib/session'
import type { Code } from '../lib/identity'
import { AppForm } from './AppForm'
import { AppsPage, DeleteApp, ScopeName, Standing, appDelete } from './Apps'
import { ConfirmWrite, useConfirmWrite, useConfirmation, useHydrated } from './Confirm'
import { BuiltInCallbacks } from './RedirectUris'

/** Copies a value once hydrated; without JavaScript the value stays selectable on its own. `label` names the button for assistive
 * tech; the visible text is only Copy or Copied. */
export function CopyButton({ value, label, copied, failed }: {
  readonly value: string
  readonly label: string
  readonly copied: string
  readonly failed: string
}) {
  const hydrated = useHydrated()
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  if (!hydrated) return null
  // Without a clipboard (an insecure page) writeText isn't there to call, so the call itself sits in the promise.
  const copy = () => Promise.resolve().then(() => navigator.clipboard.writeText(value)).then(() => setState('copied'), () => setState('failed'))
  return (
    <>
      <Button variant="outline" aria-label={label} onClick={() => void copy()} onBlur={() => setState(now => now === 'copied' ? 'idle' : now)}>
        {/* The hidden Copied reserves the wider label's width, so the button never resizes. */}
        <span className="grid justify-items-center *:col-start-1 *:row-start-1">
          <span>{state === 'copied' ? 'Copied' : 'Copy'}</span>
          <span aria-hidden="true" className="invisible">Copied</span>
        </span>
      </Button>
      <p role="status" className={state === 'failed' ? 'm-0 basis-full text-metadata text-danger' : 'sr-only'}>
        {state === 'copied' ? copied : state === 'failed' ? failed : ''}
      </p>
    </>
  )
}

/** A titled section of the app's page, with an optional action beside its heading. */
function Section({ id, title, action, children }: { readonly id: string; readonly title: string; readonly action?: ReactNode; readonly children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid gap-3">
      <SectionHeading level={2} id={id} title={title} actions={action} className="mb-0" />
      <Surface elevation="floating" className="grid gap-4 p-5 max-sm:p-4">{children}</Surface>
    </section>
  )
}

function Item({ label, children }: { readonly label: string; readonly children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
      <span className="min-w-28 text-metadata font-semibold text-muted">{label}</span>
      {children}
    </div>
  )
}

/** Why the app is restricted, or full; nothing while it works as it should. */
function statusMessage(app: IdentityOAuthApp, readAt?: number) {
  const on = app.moderation ? shortDate(app.moderation.at, readAt ?? Date.parse(app.moderation.at)) : ''
  switch (app.status) {
    case 'needs_review':
      return app.connected_users >= unreviewedLimit
        ? `Your app has ${unreviewedLimit} users. No one else can connect until someone disconnects or Tadoku approves your app.`
        : undefined
    case 'approved':
      return undefined
    case 'suspended':
      return `Tadoku suspended your app on ${on}. It can’t access connected accounts or accept new users until the suspension ends.`
    case 'rejected':
      return `Tadoku rejected your app on ${on}. Everyone has been disconnected. You can only delete this app.`
  }
}

type View = 'regenerate' | 'delete'

type PageConfirmation = {
  readonly app: IdentityOAuthApp
  readonly nativeError?: Code
  readonly cancelHref: string
  readonly onCancel: () => void
}

function RegenerateSecret({ app, nativeError, cancelHref, onCancel, onSuccess }: PageConfirmation & {
  readonly onSuccess: (secret: IdentityOAuthAppSecret) => void
}) {
  const write = useConfirmWrite({
    operation: 'app-secret',
    values: { id: app.id },
    messageValues: { app_name: app.name },
    nativeError,
    onSuccess: data => onSuccess(data as IdentityOAuthAppSecret),
  })
  return (
    <ConfirmWrite
      write={write}
      title={`Regenerate the client secret for ${app.name}?`}
      confirm="Regenerate secret"
      pendingLabel="Regenerating…"
      cancelHref={cancelHref}
      onCancel={onCancel}
    >
      <p>The old secret will stop working right away. Update your server with the new one.</p>
      <p>Users will stay connected.</p>
    </ConfirmWrite>
  )
}

function DeleteAppFromPage({ app, nativeError, cancelHref, onCancel, onSuccess }: PageConfirmation & { readonly onSuccess: () => unknown }) {
  const write = useConfirmWrite(appDelete(app, nativeError, onSuccess))
  return <DeleteApp app={app} write={write} cancelHref={cancelHref} onCancel={onCancel} />
}

/**
 * The app's page. A new or regenerated secret lives only as long as this view, so leaving it, to Edit or away, drops it.
 * Regenerate and Delete confirm in a modal over it once hydrated, and are their own page until then.
 */
export function AppDetails({ app, secret: shown, notice: given, readAt, search = {} }: {
  readonly app: IdentityOAuthApp
  readonly secret?: string
  readonly notice?: string
  readonly readAt?: number
  readonly search?: AppSearch
}) {
  const router = useRouter()
  const navigate = useNavigate()
  const toast = useToast()
  const hydrated = useHydrated()
  const { appUrl } = useIdentity()
  const [secret, setSecret] = useState(shown)
  const [notice, setNotice] = useState(given)
  const active = isActive(app.status)
  const from = search.view === 'regenerate' && active && app.has_secret ? 'regenerate' : search.view === 'delete' ? 'delete' : undefined
  const confirming = useConfirmation<View>(from, () => navigate({ to: '/apps/$id', params: { id: app.id }, search: {}, replace: true }))
  const appHref = `/apps/${app.id}`
  const view = (name: 'edit' | View) => `${appHref}?view=${name}`

  const confirmation = confirming.target === 'regenerate' ? (
    <RegenerateSecret
      app={app}
      nativeError={nativeError(search, 'app-secret')}
      cancelHref={appHref}
      onCancel={confirming.close}
      onSuccess={data => {
        setSecret(data.client_secret)
        setNotice('Client secret regenerated')
        confirming.dismiss()
      }}
    />
  ) : confirming.target === 'delete' ? (
    <DeleteAppFromPage
      app={app}
      nativeError={nativeError(search, 'app-delete')}
      cancelHref={appHref}
      onCancel={confirming.close}
      onSuccess={async () => {
        // The deleted app's own page can't reload, so Apps reloads once it shows.
        await router.navigate({ href: appsHref })
        await router.invalidate()
        toast.add({ variant: 'success', description: `${app.name} deleted.` })
      }}
    />
  ) : null
  if (confirmation && !hydrated) return confirmation

  const warning = search.view === 'edit' && !active ? `${statusLabels[app.status]} apps can’t be edited.` : undefined
  const status = statusMessage(app, readAt)
  const edit = (what: string) => active
    ? <Link to="/apps/$id" params={{ id: app.id }} search={{ view: 'edit' }} className={buttonClassName({ variant: 'ghost' })}>Edit<span className="sr-only"> {what}</span></Link>
    : null
  return (
    <AppsPage
      title={app.name}
      back={{ href: appsHref, label: 'Apps' }}
      lead={<>{clientType(app)} · {connectedUsers(app)}<Standing status={app.status} /></>}
      actions={active ? (
        <>
          {app.published ? <a className={buttonClassName({ variant: 'ghost' })} href={appUrl + appHref}>Public profile</a> : null}
          <Link to="/apps/$id" params={{ id: app.id }} search={{ view: 'edit' }} className={buttonClassName({ variant: 'outline' })}>Edit</Link>
        </>
      ) : null}
    >
      <div className="grid gap-8">
        {notice ? <Flash variant="success" icon={<CheckCircleIcon className={iconClassName()} />}>{notice}</Flash> : null}
        {warning || status ? (
          <Flash variant="warning" icon={<ExclamationTriangleIcon className={iconClassName()} />}>
            <div className="grid gap-1 *:m-0">
              {warning ? <p className="font-semibold">{warning}</p> : null}
              {status ? <p>{status}</p> : null}
              {app.moderation && !active ? <p>Reason: {app.moderation.reason}</p> : null}
            </div>
          </Flash>
        ) : null}
        <Section id="credentials" title="Credentials">
          <Item label="Client ID">
            <code className="font-mono wrap-anywhere">{app.client_id}</code>
            <CopyButton value={app.client_id} label="Copy client ID" copied="Client ID copied" failed="Couldn’t copy. Select the client ID and copy it yourself." />
          </Item>
          <Item label="Client secret">
            {app.has_secret ? <span>Set</span> : <span>None. Uses PKCE.</span>}
            {app.has_secret && active
              ? <a href={view('regenerate')} onClick={confirming.opener('regenerate')} className={buttonClassName({ variant: 'ghost' })}>Regenerate</a>
              : null}
          </Item>
          {secret ? (
            <Flash variant="warning" icon={<ExclamationTriangleIcon className={iconClassName()} />}>
              <div className="grid gap-3">
                <p className="m-0 font-semibold">Copy the client secret now. You won’t see it again.</p>
                <div className="flex flex-wrap items-center gap-3">
                  <code className="font-mono wrap-anywhere">{secret}</code>
                  <CopyButton value={secret} label="Copy client secret" copied="Client secret copied" failed="Couldn’t copy. Select the secret and copy it before you leave." />
                </div>
              </div>
            </Flash>
          ) : null}
        </Section>
        <Section id="permissions" title="Permissions" action={edit('permissions')}>
          <ul className="m-0 grid list-none gap-2 p-0">
            {allScopes.filter(scope => app.scopes.includes(scope)).map(scope => (
              <li key={scope} className="flex flex-wrap items-baseline gap-x-3 gap-y-0.5">
                <ScopeName scope={scope} /> <span className="text-metadata">{scopeAccess[scope].summary}</span>
              </li>
            ))}
          </ul>
        </Section>
        <Section id="redirect-urls" title="Redirect URLs" action={edit('redirect URLs')}>
          {app.has_secret && active && !app.redirect_uris.length
            ? <p className="m-0 font-semibold text-danger">Can’t sign in. Add a redirect URL.</p>
            : null}
          {app.redirect_uris.length ? (
            <div className="grid gap-1.5">
              <p id="custom-callbacks" className="m-0 text-metadata font-semibold text-muted">Custom</p>
              <ul aria-labelledby="custom-callbacks" className="m-0 grid list-none gap-1 p-0">
                {app.redirect_uris.map(uri => <li key={uri}><code className="font-mono text-metadata wrap-anywhere">{uri}</code></li>)}
              </ul>
            </div>
          ) : app.has_secret && active ? null : <p className="m-0 text-muted">No custom redirect URLs</p>}
          {app.has_secret ? null : <BuiltInCallbacks />}
        </Section>
        <p className="m-0">
          <a href={view('delete')} onClick={confirming.opener('delete')} className="text-danger">Delete app</a>
        </p>
      </div>
      {confirmation}
    </AppsPage>
  )
}

/** An app's page, its Edit, or the credentials a native create or regenerate landed on. */
export function AppPage({ app, secret: landed, readAt, search }: {
  readonly app: IdentityOAuthApp
  readonly secret?: string
  readonly readAt: number
  readonly search: AppSearch
}) {
  if (search.view === 'edit' && isActive(app.status)) return <AppForm app={app} search={search} />
  const created = search.created && (landed || !app.has_secret)
  const regenerated = search.regenerated && landed
  const notice = created ? 'App created' : regenerated ? 'Client secret regenerated' : search.saved ? 'Changes saved.' : undefined
  return <AppDetails app={app} secret={created || regenerated ? landed : undefined} notice={notice} readAt={readAt} search={search} />
}
