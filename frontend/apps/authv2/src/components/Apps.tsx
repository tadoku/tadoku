import { Link, useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import type { IdentityOAuthApp, IdentityOAuthAppList, IdentityOAuthConnection, IdentityOAuthConnectionList } from 'api-client'
import { Button, EmptyState, PageHeader, Surface, buttonClassName, cn, useToast, type NavigationLinkProps } from 'paper-ui'
import { PlusIcon, iconClassName } from 'paper-ui/icons'
import type { MouseEvent, ReactNode } from 'react'
import { ago, allScopes, appsHref, clientType, connectedUsers, isActive, type Read } from '../lib/oauth'
import type { AccountSearch } from '../lib/search'
import { ConfirmWrite, useConfirmation } from './Confirm'

export type Connections = IdentityOAuthConnectionList
export type Apps = IdentityOAuthAppList

const appLimit = 5

/** The router's link for the page header's back link. */
const routerLink = ({ href, ...props }: NavigationLinkProps) => {
  // A query string goes in `search`, so the router matches the path when it preloads.
  const [to, query] = href.split('?')
  return <Link to={to} search={query ? Object.fromEntries(new URLSearchParams(query)) : undefined} {...props} />
}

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

/** A scope as an app or developer names it. */
export const ScopeName = ({ scope }: { readonly scope: string }) => (
  <code className="whitespace-nowrap bg-action-soft px-1.5 font-mono text-metadata leading-metadata text-ink">{scope}</code>
)

/** A suspension or rejection, after the row's other detail. */
export function Standing({ status }: { readonly status: IdentityOAuthApp['status'] }) {
  if (status !== 'suspended' && status !== 'rejected') return null
  return <span className="whitespace-nowrap"><span aria-hidden="true"> · </span><strong className="font-semibold text-danger">{status === 'suspended' ? 'Suspended' : 'Rejected'}</strong></span>
}

const cell = cn('px-5 py-4 align-middle max-tablet:block max-tablet:p-0 max-tablet:py-0.5')
const mobileLabel = (label: string) => <span className="me-2 inline-block min-w-20 text-metadata text-muted tablet:hidden">{label}</span>

/** A table that stacks each row on a phone, labelling its cells there instead of in a header. */
function AppsTable({ label, headers, empty, children }: {
  readonly label: string
  readonly headers: readonly string[]
  readonly empty: string
  readonly children: ReactNode[]
}) {
  return (
    <Surface elevation="floating" className="p-0">
      <table aria-labelledby={label} className="w-full border-collapse text-start max-tablet:block">
        <thead className="max-tablet:sr-only">
          <tr className="border-b border-rule">
            {headers.map(header => <th key={header} scope="col" className="px-5 py-2.5 text-start text-metadata font-semibold text-muted">{header}</th>)}
            <th scope="col" className="px-5 py-2.5"><span className="sr-only">Actions</span></th>
          </tr>
        </thead>
        <tbody className="max-tablet:block">
          {children.length ? children : (
            <tr className="max-tablet:block"><td colSpan={headers.length + 1} className="px-5 py-5 text-muted max-tablet:block">{empty}</td></tr>
          )}
        </tbody>
      </table>
    </Surface>
  )
}

const row = cn('border-t border-rule-subtle first:border-t-0 max-tablet:block max-tablet:px-5 max-tablet:py-3.5')
const actions = `${cell} w-px whitespace-nowrap text-end max-tablet:w-auto max-tablet:pt-2.5 max-tablet:text-start`

function ConnectionRow({ connection, readAt, remove }: {
  readonly connection: IdentityOAuthConnection
  readonly readAt: number
  readonly remove: (event: MouseEvent<HTMLAnchorElement>) => void
}) {
  const used = connection.last_used_at ? ago(connection.last_used_at, readAt) : 'Not used yet'
  return (
    <tr className={row}>
      <td className={`${cell} tablet:min-w-48`}>
        <span className="block font-semibold wrap-anywhere">{connection.app_name}</span>
        <span className="block text-metadata text-muted">by {connection.owner_display_name}<Standing status={connection.status} /></span>
      </td>
      <td className={cell}>{mobileLabel('Access')}<span className="inline-flex flex-wrap gap-1 align-middle">{allScopes.filter(scope => connection.scopes.includes(scope)).map(scope => <ScopeName key={scope} scope={scope} />)}</span></td>
      <td className={`${cell} whitespace-nowrap`}>{mobileLabel('Last used')}{used.charAt(0).toUpperCase() + used.slice(1)}</td>
      <td className={actions}>
        <a href={`${appsHref}&remove=${connection.app_id}`} onClick={remove} className={buttonClassName({ variant: 'destructive-ghost', className: 'max-tablet:-ms-3' })}>
          Remove access<span className="sr-only"> for {connection.app_name}</span>
        </a>
      </td>
    </tr>
  )
}

function AppRow({ app, remove }: { readonly app: IdentityOAuthApp; readonly remove: (event: MouseEvent<HTMLAnchorElement>) => void }) {
  return (
    <tr className={row}>
      <td className={cell}>
        <Link to="/apps/$id" params={{ id: app.id }} className="block font-semibold wrap-anywhere">{app.name}</Link>
        <span className="block text-metadata text-muted">{clientType(app)}<Standing status={app.status} /></span>
      </td>
      <td className={`${cell} whitespace-nowrap`}>{mobileLabel('Users')}{connectedUsers(app)}</td>
      <td className={actions}>
        {isActive(app.status) ? (
          <Link to="/apps/$id" params={{ id: app.id }} search={{ view: 'edit' }} className={buttonClassName({ variant: 'ghost', className: 'max-tablet:-ms-3' })}>
            Edit<span className="sr-only"> {app.name}</span>
          </Link>
        ) : null}
        <a href={`${appsHref}&delete=${app.id}`} onClick={remove} className={buttonClassName({ variant: 'destructive-ghost', className: isActive(app.status) ? '' : 'max-tablet:-ms-3' })}>
          Delete<span className="sr-only"> {app.name}</span>
        </a>
      </td>
    </tr>
  )
}

/** The confirmation Settings → Apps opens: removing a connection's access, or deleting one of the account's apps. */
function AppsConfirmation({ connection, app, search, onCancel, onDone }: {
  readonly connection?: IdentityOAuthConnection
  readonly app?: IdentityOAuthApp
  readonly search: AccountSearch
  readonly onCancel: () => void
  readonly onDone: (message: string, heading: string) => Promise<void>
}) {
  if (connection) {
    const { app_name: name, scopes } = connection
    return (
      <ConfirmWrite
        key={connection.app_id}
        operation="connection-delete"
        title={`Remove access for ${name}?`}
        values={{ app_id: connection.app_id }}
        messageValues={{ app_name: name }}
        nativeError={search.form === 'connection-delete' ? search.error : undefined}
        confirm="Remove access"
        pendingLabel="Removing…"
        destructive
        cancelHref={appsHref}
        onCancel={onCancel}
        onSuccess={() => onDone(`You’ve removed access for ${name}.`, 'connected-apps-heading')}
      >
        <p>
          {connection.status === 'suspended'
            ? `${name} is suspended. If you remove it now, it won’t regain access when the suspension ends.`
            : `${name} will lose access to your account right away.`}
        </p>
        {scopes.includes('logs:write') ? <p>You’ll keep the logs it added.</p> : null}
        {scopes.includes('logs:read') ? <p>This won’t delete any copies the app has saved.</p> : null}
      </ConfirmWrite>
    )
  }
  if (!app) return null
  return (
    <DeleteApp
      app={app}
      nativeError={search.form === 'app-delete' ? search.error : undefined}
      cancelHref={appsHref}
      onCancel={onCancel}
      onSuccess={() => onDone(`${app.name} deleted.`, 'your-apps-heading')}
    />
  )
}

/** Delete's confirmation, with the lines the app's users and permissions call for. */
export function DeleteApp({ app, nativeError, cancelHref, onCancel, onSuccess }: {
  readonly app: IdentityOAuthApp
  readonly nativeError?: AccountSearch['error']
  readonly cancelHref: string
  readonly onCancel: () => void
  readonly onSuccess: () => unknown
}) {
  const users = app.connected_users
  return (
    <ConfirmWrite
      key={app.id}
      operation="app-delete"
      title={`Delete ${app.name}?`}
      values={{ id: app.id }}
      messageValues={{ app_name: app.name }}
      nativeError={nativeError}
      confirm="Delete app"
      pendingLabel="Deleting…"
      destructive
      cancelHref={cancelHref}
      onCancel={onCancel}
      onSuccess={onSuccess}
    >
      {users ? <p>{users === 1 ? 'This will disconnect 1 user.' : `This will disconnect ${users} users.`}</p> : null}
      {app.scopes.includes('logs:write') ? <p>Deleting the app won’t delete the logs it added.</p> : null}
      <p>You can’t undo this.</p>
    </ConfirmWrite>
  )
}

/** Before hydration, and without JavaScript, Settings → Apps' open confirmation is the whole page. */
export function AppsConfirmationPage({ connections, apps, search }: {
  readonly connections: readonly IdentityOAuthConnection[]
  readonly apps: Read<Apps>
  readonly search: AccountSearch
}) {
  const connection = connections.find(each => each.app_id === search.remove)
  const app = apps.status === 'ready' ? apps.data.apps.find(each => each.id === search.delete) : undefined
  if (!connection && !app) return null
  return <AppsConfirmation connection={connection} app={app} search={search} onCancel={() => {}} onDone={async () => {}} />
}

/** Settings → Apps: the apps the account connected, and the apps it built, each in its own table. */
export function AppsTab({ connections, apps, search, readAt }: {
  readonly connections: readonly IdentityOAuthConnection[]
  readonly apps: Read<Apps>
  readonly search: AccountSearch
  readonly readAt: number
}) {
  const router = useRouter()
  const navigate = useNavigate()
  const toast = useToast()
  const closeUrl = () => navigate({ to: '.', search: { tab: 'apps', return_to: search.return_to }, replace: true })
  const removing = useConfirmation(search.remove, closeUrl)
  const deleting = useConfirmation(search.delete, closeUrl)
  const own = apps.status === 'ready' ? apps.data.apps : []
  const full = own.length >= appLimit
  const done = async (message: string, heading: string) => {
    removing.dismiss()
    deleting.dismiss()
    // The list reloads first, so it never shows the removed app again.
    await router.invalidate()
    await closeUrl()
    toast.add({ variant: 'success', description: message })
    // oxlint-disable-next-line paper/no-effect -- Move focus to the list after the closing modal has restored it to its trigger.
    requestAnimationFrame(() => document.getElementById(heading)?.focus())
  }
  const close = () => { removing.close(); deleting.close() }
  const heading = cn('m-0 font-display text-section leading-section focus:outline-none')

  return (
    <div className="grid gap-10">
      <section aria-labelledby="connected-apps-heading" className="grid gap-3">
        <h2 id="connected-apps-heading" tabIndex={-1} className={heading}>Connected apps</h2>
        <AppsTable label="connected-apps-heading" headers={['App', 'Access', 'Last used']} empty="No connected apps">
          {connections.map(connection => (
            <ConnectionRow key={connection.app_id} connection={connection} readAt={readAt} remove={removing.opener(connection.app_id)} />
          ))}
        </AppsTable>
      </section>
      <section aria-labelledby="your-apps-heading" className="grid gap-3">
        <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
          <h2 id="your-apps-heading" tabIndex={-1} className={heading}>
            Your apps{apps.status === 'ready' ? <span className="ms-2 font-body text-metadata font-regular text-muted">{own.length} of {appLimit}</span> : null}
          </h2>
          {full || apps.status !== 'ready'
            ? <Button disabled leadingIcon={<PlusIcon className={iconClassName('compact')} aria-hidden="true" />}>Create app</Button>
            : <Link to="/apps/new" className={buttonClassName()}><PlusIcon className={iconClassName('compact')} aria-hidden="true" />Create app</Link>}
        </div>
        {apps.status === 'ready' ? (
          <AppsTable label="your-apps-heading" headers={['App', 'Users']} empty="No apps yet">
            {own.map(app => <AppRow key={app.id} app={app} remove={deleting.opener(app.id)} />)}
          </AppsTable>
        ) : <AppsUnavailable />}
        <p className="m-0"><a href="https://tadoku.github.io/tadoku/api/">Developer documentation</a></p>
      </section>
      <AppsConfirmation
        connection={connections.find(each => each.app_id === removing.target)}
        app={own.find(each => each.id === deleting.target)}
        search={search}
        onCancel={close}
        onDone={done}
      />
    </div>
  )
}

function AppsUnavailable() {
  const href = useLocation({ select: location => location.href })
  return (
    <EmptyState
      headingLevel={3}
      variant="surface"
      title="We couldn’t load your apps"
      actions={<a className={buttonClassName({ variant: 'outline' })} href={href}>Try again</a>}
    />
  )
}

/** A read that failed for a reason other than oauth-apps being off. */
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

