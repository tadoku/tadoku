import { Link, useLocation, useRouter } from '@tanstack/react-router'
import type { IdentityOAuthConnection, IdentityOAuthConnectionList } from 'api-client'
import { Button, EmptyState, PageHeader, Surface, buttonClassName, useToast, type NavigationLinkProps } from 'paper-ui'
import type { ReactNode } from 'react'
import { useAccountForm } from '../lib/account-form'
import { ago, consentScopes, nativeError, settingsBack, shortDate, useLoginAgain, type AppSearch } from '../lib/oauth'
import { CardPage } from '../patterns/CardPage'
import { FormProblem } from './AccountForm'

export type Connections = IdentityOAuthConnectionList

/** The router's link for the page header's back link. */
const routerLink = ({ href, ...props }: NavigationLinkProps) => <Link to={href} {...props} />

type Back = { readonly href: string; readonly label: string }

/** A Settings-width page under a header with a back link. */
export function AppsPage({ title, back, status, lead, actions, children }: {
  readonly title: string
  readonly back: Back
  readonly status?: ReactNode
  readonly lead?: ReactNode
  readonly actions?: ReactNode
  readonly children: ReactNode
}) {
  return (
    <div className="mx-auto w-settings">
      <PageHeader title={title} backLink={back} renderLink={routerLink} status={status} lead={lead} actions={actions} className="mb-8" />
      {children}
    </div>
  )
}

/** A labelled value and its action, laid out as a Settings row. */
export function Row({ label, children, action }: { readonly label: string; readonly children: ReactNode; readonly action?: ReactNode }) {
  const id = `${label.toLowerCase().replaceAll(' ', '-')}-label`
  return (
    <section className="grid grid-cols-settings-row items-center gap-x-6 gap-y-1 px-5 py-4 [&+&]:border-t [&+&]:border-rule-subtle max-tablet:grid-cols-content-end" aria-labelledby={id}>
      <h2 id={id} className="m-0 font-body text-metadata leading-metadata font-regular text-muted max-tablet:col-span-full">{label}</h2>
      <div className="min-w-0 text-body leading-body text-ink wrap-anywhere">{children}</div>
      {action ?? <span />}
    </section>
  )
}

function ManageRow({ title, value, to }: { readonly title: string; readonly value: string; readonly to: '/connected-apps' | '/apps' }) {
  return (
    <Row
      label={title}
      action={<Link to={to} className={buttonClassName({ variant: 'outline' })}>Manage<span className="sr-only"> {title.toLowerCase()}</span></Link>}
    >
      {value}
    </Row>
  )
}

/** Settings → Apps: the apps the account connected, and the apps it built. */
export function AppsTab({ connections }: { readonly connections: readonly IdentityOAuthConnection[] }) {
  const count = connections.length
  return (
    <Surface className="p-0">
      <ManageRow
        title="Connected apps"
        value={count === 0 ? 'You haven’t connected any apps.' : count === 1 ? '1 app connected' : `${count} apps connected`}
        to="/connected-apps"
      />
      <ManageRow title="Your apps" value="Create an app or manage one you’ve built." to="/apps" />
    </Surface>
  )
}

function ConnectionRow({ connection, readAt }: { readonly connection: IdentityOAuthConnection; readonly readAt: number }) {
  const { app_name: app, status } = connection
  return (
    <li className="flex items-start justify-between gap-x-6 px-5 py-4 [&+&]:border-t [&+&]:border-rule-subtle">
      <div className="grid min-w-0 flex-1 gap-1 *:m-0 wrap-anywhere">
        <h2 className="font-body text-body leading-body font-semibold">{app}</h2>
        <p className="text-metadata leading-metadata text-muted">
          By {connection.owner_display_name}{status === 'needs_review' ? ' · Not reviewed by Tadoku' : ''}
        </p>
        {status === 'suspended' ? (
          <p className="text-metadata leading-metadata">
            <strong className="text-warning">Suspended by Tadoku</strong> It can’t access your account right now.
          </p>
        ) : null}
        <p className="text-metadata leading-metadata">{connection.scopes.map(scope => consentScopes[scope]).join(' · ')}</p>
        <p className="text-metadata leading-metadata text-muted">
          Connected {shortDate(connection.connected_at, readAt)} · {connection.last_used_at ? `Last used ${ago(connection.last_used_at, readAt)}` : 'Not used yet'}
        </p>
      </div>
      <Link to="/connected-apps" search={{ remove: connection.app_id }} className={buttonClassName({ variant: 'outline' })}>
        Remove access<span className="sr-only"> for {app}</span>
      </Link>
    </li>
  )
}

function RemoveAccess({ connection, search }: { readonly connection: IdentityOAuthConnection; readonly search: AppSearch }) {
  const router = useRouter()
  const toast = useToast()
  const { app_name: app, scopes } = connection
  const { form, formProps, pending, problem } = useAccountForm({
    operation: 'connection-delete',
    id: 'connection-delete',
    defaultValues: { app_id: connection.app_id },
    nativeError: nativeError(search, 'connection-delete'),
    messageValues: { app_name: app },
    reauthenticate: useLoginAgain(),
    onSuccess: async () => {
      // The list reloads first, so it never shows the removed app again.
      await router.invalidate()
      await router.navigate({ to: '/connected-apps', search: {} })
      toast.add({ variant: 'success', description: `You’ve removed access for ${app}.` })
    },
  })
  return (
    <CardPage title={`Remove access for ${app}?`}>
      <div className="mb-7 grid gap-4 *:m-0 *:leading-170">
        <p>
          {connection.status === 'suspended'
            ? `${app} is suspended. If you remove it now, it won’t regain access when the suspension ends.`
            : `${app} will lose access to your account right away.`}
        </p>
        {scopes.includes('logs:write') ? <p>You’ll keep the logs it added.</p> : null}
        {scopes.includes('logs:read') ? <p>This won’t delete any copies the app has saved.</p> : null}
      </div>
      <form.AppForm>
        <form.Form {...formProps} className="grid min-w-0 gap-5">
          <FormProblem problem={problem} />
          <input type="hidden" name="app_id" value={connection.app_id} />
          <div className="flex flex-wrap items-center gap-x-5 gap-y-3 *:shrink-0">
            <Link to="/connected-apps" className={buttonClassName({ variant: 'ghost' })}>Cancel</Link>
            <Button type="submit" variant="destructive" loading={pending} loadingLabel="Removing…">Remove access</Button>
          </div>
        </form.Form>
      </form.AppForm>
    </CardPage>
  )
}

export function ConnectedApps({ connections, readAt, search }: {
  readonly connections: readonly IdentityOAuthConnection[]
  readonly readAt: number
  readonly search: AppSearch
}) {
  const removing = connections.find(connection => connection.app_id === search.remove)
  if (removing) return <RemoveAccess key={removing.app_id} connection={removing} search={search} />
  return (
    <AppsPage title="Connected apps" back={settingsBack}>
      {connections.length ? (
        <Surface className="p-0">
          <ul className="m-0 list-none p-0">
            {connections.map(connection => <ConnectionRow key={connection.app_id} connection={connection} readAt={readAt} />)}
          </ul>
        </Surface>
      ) : <EmptyState headingLevel={2} variant="surface" title="You haven’t connected any apps" />}
    </AppsPage>
  )
}

/** A list read that failed for a reason other than oauth-apps being off. */
export function LoadFailed({ title, message, back }: { readonly title: string; readonly message: string; readonly back: Back }) {
  const href = useLocation({ select: location => location.href })
  return (
    <AppsPage title={title} back={back}>
      <EmptyState
        headingLevel={2}
        variant="surface"
        title={message}
        actions={<a className={buttonClassName({ variant: 'outline' })} href={href}>Try again</a>}
      />
    </AppsPage>
  )
}
