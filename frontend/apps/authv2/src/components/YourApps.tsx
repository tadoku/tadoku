import { Link, useRouter } from '@tanstack/react-router'
import type { IdentityOAuthApp, IdentityOAuthAppCreated, IdentityOAuthAppSecret, IdentityOAuthScope } from 'api-client'
import { Button, EmptyState, Flash, PageHeader, StatusTag, Surface, buttonClassName, useStore, useToast } from 'paper-ui'
import { useState, useSyncExternalStore, type ReactNode } from 'react'
import { useAccountForm } from '../lib/account-form'
import { appNameProblem, scopeFields } from '../lib/identity'
import {
  connectedUsers, formScopes, isActive, nativeError, settingsBack, shortDate, statusLabels, unreviewedLimit, useLoginAgain,
  type AppSearch, type AppStatus,
} from '../lib/oauth'
import { CardPage } from '../patterns/CardPage'
import { FormProblem } from './AccountForm'
import { AppsPage, Row } from './Apps'

const appsBack = { href: '/apps', label: 'Back to your apps' }
const appLimit = 5
const tones: Record<AppStatus, 'neutral' | 'success' | 'warning' | 'danger'> = {
  needs_review: 'neutral',
  approved: 'success',
  suspended: 'warning',
  rejected: 'danger',
}
const subscribeNever = () => () => {}

const Status = ({ status }: { readonly status: AppStatus }) => <StatusTag tone={tones[status]}>{statusLabels[status]}</StatusTag>

export function YourApps({ apps, readAt }: { readonly apps: readonly IdentityOAuthApp[]; readonly readAt: number }) {
  const full = apps.length >= appLimit
  return (
    <AppsPage
      title="Your apps"
      back={settingsBack}
      actions={full ? null : <Link to="/apps/new" className={buttonClassName()}>New app</Link>}
    >
      {full ? <p className="mb-5 mt-0">You’ve reached the limit of {appLimit} apps per account.</p> : null}
      {apps.length ? (
        <Surface className="p-0">
          <ul className="m-0 list-none p-0">
            {apps.map(app => (
              <li key={app.id} className="flex flex-wrap items-center justify-between gap-x-6 gap-y-2 px-5 py-4 [&+&]:border-t [&+&]:border-rule-subtle">
                <div className="grid min-w-0 gap-1 *:m-0 wrap-anywhere">
                  <h2 className="font-body text-body leading-body font-semibold">
                    <Link to="/apps/$id" params={{ id: app.id }}>{app.name}</Link>
                  </h2>
                  <p className="text-metadata leading-metadata text-muted">{connectedUsers(app)} · Created {shortDate(app.created_at, readAt)}</p>
                </div>
                <Status status={app.status} />
              </li>
            ))}
          </ul>
        </Surface>
      ) : <EmptyState headingLevel={2} variant="surface" title="You haven’t created any apps yet" />}
      <p className="mb-0 mt-10"><a href="https://tadoku.github.io/tadoku/api/">Developer documentation</a></p>
    </AppsPage>
  )
}

/** Copies a value once hydrated; without JavaScript the value stays selectable on its own. */
export function CopyButton({ value, label, copied, failed }: {
  readonly value: string
  readonly label: string
  readonly copied: string
  readonly failed: string
}) {
  const hydrated = useSyncExternalStore(subscribeNever, () => true, () => false)
  const [state, setState] = useState<'idle' | 'copied' | 'failed'>('idle')
  if (!hydrated) return null
  // Without a clipboard (an insecure page) writeText isn't there to call, so the call itself sits in the promise.
  const copy = () => Promise.resolve().then(() => navigator.clipboard.writeText(value)).then(() => setState('copied'), () => setState('failed'))
  return (
    <>
      <Button variant="outline" onClick={() => void copy()} onBlur={() => setState(now => now === 'copied' ? 'idle' : now)}>
        {state === 'copied' ? 'Copied' : label}
      </Button>
      <p role="status" className={state === 'failed' ? 'm-0 col-span-full basis-full text-metadata text-danger' : 'sr-only'}>
        {state === 'copied' ? copied : state === 'failed' ? failed : ''}
      </p>
    </>
  )
}

const clientId = (app: IdentityOAuthApp) => (
  <Row
    label="Client ID"
    action={<CopyButton value={app.client_id} label="Copy client ID" copied="Client ID copied" failed="Couldn’t copy. Select the client ID and copy it yourself." />}
  >
    <code>{app.client_id}</code>
  </Row>
)

/** The one-time display of a new app's credentials or a replaced secret. */
function Credentials({ app, secret, title }: {
  readonly app: IdentityOAuthApp
  readonly secret?: string
  readonly title: string
}) {
  return (
    <div className="mx-auto w-settings">
      <PageHeader title={title} />
      <Surface className="p-0">
        {clientId(app)}
        {secret ? (
          <Row
            label="Client secret"
            action={<CopyButton value={secret} label="Copy client secret" copied="Client secret copied" failed="Couldn’t copy. Select the secret and copy it before you leave." />}
          >
            <code>{secret}</code>
          </Row>
        ) : null}
      </Surface>
      {secret ? (
        <Flash variant="warning" className="mt-5">
          Copy your client secret now. You won’t see it again. Keep it on your server. Don’t include it in your app’s source code.
        </Flash>
      ) : null}
      <Link to="/apps/$id" params={{ id: app.id }} search={{}} className={buttonClassName({ className: 'mt-8' })}>Done</Link>
    </div>
  )
}

type FormValues = { name: string; scope_profile: boolean; scope_read: boolean; scope_write: boolean; server: boolean; redirect_uris: string }

const permissions = Object.entries(scopeFields) as [keyof typeof scopeFields, IdentityOAuthScope][]

/** New app, or with `app` its Edit: the permissions it may request and its redirect URLs. */
export function AppForm({ app, search }: { readonly app?: IdentityOAuthApp; readonly search: AppSearch }) {
  const router = useRouter()
  const [created, setCreated] = useState<IdentityOAuthAppCreated>()
  const operation = app ? 'app-update' : 'app-create'
  const { form, formProps, fieldId, pending, problem } = useAccountForm({
    operation,
    id: operation,
    defaultValues: {
      name: '',
      scope_profile: Boolean(app?.scopes.includes('profile:read')),
      scope_read: Boolean(app?.scopes.includes('logs:read')),
      scope_write: Boolean(app?.scopes.includes('logs:write')),
      server: false,
      redirect_uris: app?.redirect_uris.join('\n') ?? '',
    } satisfies FormValues,
    nativeError: nativeError(search, operation),
    messageValues: { line: String(search.line ?? '') },
    reauthenticate: useLoginAgain(),
    body: values => ({
      id: app?.id ?? '',
      name: values.name,
      ...Object.fromEntries(permissions.map(([field]) => [field, values[field] ? 'on' : ''])),
      server: values.server ? 'on' : '',
      redirect_uris: values.redirect_uris,
    }),
    onSuccess: async (_, data) => {
      if (!app) {
        setCreated(data as IdentityOAuthAppCreated)
        // A list preloaded before the create must not leave the new app out. Nothing on this page reloads, so a
        // failed session read can't replace the one-time credentials.
        return router.clearCache()
      }
      await router.invalidate()
      await router.navigate({ to: '/apps/$id', params: { id: app.id }, search: { saved: 1 } })
    },
  })
  const values = useStore(form.store, state => state.values)
  if (created) return <Credentials app={created.app} secret={created.client_secret} title={`${created.app.name} created.`} />

  const chosen = permissions.filter(([field]) => values[field]).map(([, scope]) => scope)
  const added = app ? chosen.filter(scope => !app.scopes.includes(scope)) : []
  const removed = app ? app.scopes.filter(scope => !chosen.includes(scope)) : []
  const server = app ? app.has_secret : values.server
  return (
    <AppsPage title={app ? `Edit ${app.name}` : 'New app'} back={appsBack}>
      <form.AppForm>
        <form.Form {...formProps} className="grid min-w-0 gap-6">
          <FormProblem problem={problem} />
          {app ? <input type="hidden" name="id" value={app.id} /> : (
            <form.AppField name="name" validators={{ onChange: ({ value }) => appNameProblem(value) }}>
              {field => (
                <field.Input
                  id={fieldId('name')}
                  label="App name"
                  hint="People see this name and your display name when they connect your app."
                  required
                  maxLength={200}
                  autoFocus
                />
              )}
            </form.AppField>
          )}
          <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0" aria-describedby="permissions-help">
            <legend className="mb-1 p-0 font-semibold">Permissions</legend>
            <p id="permissions-help" className="m-0 text-metadata leading-metadata text-muted">
              Choose which permissions your app can request. It doesn’t have to ask for all of them.
            </p>
            {permissions.map(([name, scope]) => (
              <form.AppField key={name} name={name}>
                {field => (
                  <field.Checkbox
                    id={fieldId(name)}
                    label={formScopes[scope]}
                    hint={scope === 'logs:write' ? 'Your app can also choose which logs count toward contests the user has joined.' : undefined}
                  />
                )}
              </form.AppField>
            ))}
          </fieldset>
          {added.length ? <p className="m-0">Users will see the new permissions the next time your app asks for them.</p> : null}
          {removed.length ? (
            <div className="grid gap-1 *:m-0">
              <p>As soon as you save, your app loses these permissions for all users.</p>
              <p className="text-muted">{removed.map(scope => formScopes[scope]).join(' · ')}</p>
            </div>
          ) : null}
          {app ? null : (
            <form.AppField name="server">
              {field => (
                <field.Checkbox
                  id={fieldId('server')}
                  label="Runs on a server"
                  hint="Check this if your app can keep a client secret on a server. Leave it unchecked for desktop, mobile, command-line or browser-only apps."
                />
              )}
            </form.AppField>
          )}
          <form.AppField name="redirect_uris">
            {field => (
              <field.TextArea
                id={fieldId('redirect_uris')}
                label="Redirect URLs"
                rows={4}
                spellCheck={false}
                autoCapitalize="none"
                hint={`Enter one URL per line. Use the exact URLs your app sends to Tadoku. ${server
                  ? 'Leave this blank if your app only uses device codes.'
                  : 'Leave this blank if your app only uses local redirects, the Tadoku code page or device codes.'}`}
              />
            )}
          </form.AppField>
          {app ? null : (
            <p className="m-0">
              Up to {unreviewedLimit} people can connect your app before Tadoku approves it. Until then, they’ll see “Not reviewed by
              Tadoku” when they connect.
            </p>
          )}
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 *:shrink-0">
            {app
              ? <Link to="/apps/$id" params={{ id: app.id }} search={{}} className={buttonClassName({ variant: 'ghost' })}>Cancel</Link>
              : <Link to="/apps" className={buttonClassName({ variant: 'ghost' })}>Cancel</Link>}
            {app
              ? <Button type="submit" loading={pending} loadingLabel="Saving">Save changes</Button>
              : <Button type="submit" loading={pending} loadingLabel="Creating">Create app</Button>}
          </div>
        </form.Form>
      </form.AppForm>
    </AppsPage>
  )
}

/** A confirmation that posts the app's ID and nothing else. */
function Confirm({ app, search, operation, title, confirm, pendingLabel, onSuccess, children }: {
  readonly app: IdentityOAuthApp
  readonly search: AppSearch
  readonly operation: 'app-secret' | 'app-delete'
  readonly title: string
  readonly confirm: string
  readonly pendingLabel: string
  readonly onSuccess: (data: unknown) => unknown
  readonly children: ReactNode
}) {
  const { form, formProps, pending, problem } = useAccountForm({
    operation,
    id: operation,
    defaultValues: { id: app.id },
    nativeError: nativeError(search, operation),
    messageValues: { app_name: app.name },
    reauthenticate: useLoginAgain(),
    onSuccess: (_, data) => onSuccess(data),
  })
  return (
    <CardPage title={title}>
      <div className="mb-7 grid gap-4 *:m-0 *:leading-170">{children}</div>
      <form.AppForm>
        <form.Form {...formProps} className="grid min-w-0 gap-5">
          <FormProblem problem={problem} />
          <input type="hidden" name="id" value={app.id} />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 *:shrink-0">
            <Link to="/apps/$id" params={{ id: app.id }} search={{}} className={buttonClassName({ variant: 'ghost' })}>Cancel</Link>
            <Button type="submit" variant={operation === 'app-delete' ? 'destructive' : 'default'} loading={pending} loadingLabel={pendingLabel}>
              {confirm}
            </Button>
          </div>
        </form.Form>
      </form.AppForm>
    </CardPage>
  )
}

function statusMessage(app: IdentityOAuthApp, readAt: number) {
  const on = app.moderation ? shortDate(app.moderation.at, readAt) : ''
  switch (app.status) {
    case 'needs_review':
      return app.connected_users >= unreviewedLimit
        ? `Your app has ${unreviewedLimit} users. No one else can connect until someone disconnects or Tadoku approves your app.`
        : `Tadoku hasn’t reviewed your app yet. Up to ${unreviewedLimit} people can connect it.`
    case 'approved':
      return `Tadoku has approved your app. The ${unreviewedLimit}-user limit no longer applies.`
    case 'suspended':
      return `Tadoku suspended your app on ${on}. It can’t access connected accounts or accept new users until the suspension ends.`
    case 'rejected':
      return `Tadoku rejected your app on ${on}. Everyone has been disconnected. You can only delete this app.`
  }
}

/**
 * Regenerate's confirmation, then the new secret, shown straight away like a create's, without a navigation that could
 * fail. The secret lives only as long as this view, so leaving it, by Done or Back, drops it.
 */
function RegenerateSecret({ app, search }: { readonly app: IdentityOAuthApp; readonly search: AppSearch }) {
  const [replaced, setReplaced] = useState<string>()
  if (replaced) return <Credentials app={app} secret={replaced} title="New client secret" />
  return (
    <Confirm
      app={app}
      search={search}
      operation="app-secret"
      title={`Regenerate the client secret for ${app.name}?`}
      confirm="Regenerate secret"
      pendingLabel="Regenerating…"
      onSuccess={data => setReplaced((data as IdentityOAuthAppSecret).client_secret)}
    >
      <p>The old secret will stop working right away. Update your server with the new one.</p>
      <p>Users will stay connected.</p>
    </Confirm>
  )
}

/** An app's page, one of its views, or the credentials a native create or regenerate landed on. */
export function AppPage({ app, secret: landed, readAt, search }: {
  readonly app: IdentityOAuthApp
  readonly secret?: string
  readonly readAt: number
  readonly search: AppSearch
}) {
  const router = useRouter()
  const toast = useToast()
  const active = isActive(app.status)
  const users = app.connected_users

  if (search.created && (landed || !app.has_secret)) return <Credentials app={app} secret={landed} title={`${app.name} created.`} />
  if (search.regenerated && landed) return <Credentials app={app} secret={landed} title="New client secret" />
  if (search.view === 'edit' && active) return <AppForm app={app} search={search} />
  if (search.view === 'regenerate' && active && app.has_secret) return <RegenerateSecret key="app-secret" app={app} search={search} />
  if (search.view === 'delete') {
    return (
      <Confirm
        key="app-delete"
        app={app}
        search={search}
        operation="app-delete"
        title={`Delete ${app.name}?`}
        confirm="Delete app"
        pendingLabel="Deleting…"
        onSuccess={async () => {
          // The deleted app's own page can't reload, so Your apps reloads once it shows.
          await router.navigate({ to: '/apps' })
          await router.invalidate()
          toast.add({ variant: 'success', description: `${app.name} deleted.` })
        }}
      >
        {users ? <p>{users === 1 ? 'This will disconnect 1 user.' : `This will disconnect ${users} users.`}</p> : null}
        {app.scopes.includes('logs:write') ? <p>Deleting the app won’t delete the logs it added.</p> : null}
        <p>You can’t undo this.</p>
      </Confirm>
    )
  }

  const view = (name: 'edit' | 'regenerate' | 'delete') => ({ to: '/apps/$id', params: { id: app.id }, search: { view: name } }) as const
  return (
    <AppsPage title={app.name} back={appsBack} status={<Status status={app.status} />} lead={`${connectedUsers(app)} · Created ${shortDate(app.created_at, readAt)}`}>
      {search.saved ? <p role="status" className="mb-5 mt-0 text-success">Changes saved.</p> : null}
      <div className="mb-6 grid gap-1 *:m-0">
        <p>{statusMessage(app, readAt)}</p>
        {app.moderation && !active ? <p>Reason: {app.moderation.reason}</p> : null}
      </div>
      <Surface className="p-0">
        {clientId(app)}
        {app.has_secret ? (
          <Row label="Client secret" action={active ? <Link {...view('regenerate')} className={buttonClassName({ variant: 'outline' })}>Regenerate secret…</Link> : undefined}>
            <span aria-hidden="true">••••••••••</span><span className="sr-only">Hidden</span>
          </Row>
        ) : null}
        <Row
          label="Permissions"
          action={active ? <Link {...view('edit')} className={buttonClassName({ variant: 'outline' })}>Edit<span className="sr-only"> permissions and redirect URLs</span></Link> : undefined}
        >
          {app.scopes.map(scope => formScopes[scope]).join(' · ')}
        </Row>
        <Row label="Redirect URLs">
          {app.redirect_uris.length
            ? <ul className="m-0 grid list-none gap-1 p-0">{app.redirect_uris.map(uri => <li key={uri}><code>{uri}</code></li>)}</ul>
            : 'None'}
        </Row>
      </Surface>
      <p className="mb-0 mt-10"><Link {...view('delete')} className="text-danger">Delete app…</Link></p>
    </AppsPage>
  )
}
