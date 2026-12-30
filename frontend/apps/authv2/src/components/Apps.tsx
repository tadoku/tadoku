import { Link, useLocation, useNavigate, useRouter } from '@tanstack/react-router'
import type { IdentityOAuthApp, IdentityOAuthAppList, IdentityOAuthConnection, IdentityOAuthConnectionList } from 'api-client'
import { Button, EmptyState, Flash, PageHeader, SectionHeading, Surface, Table, buttonClassName, useToast, type NavigationLinkProps, type TableColumn } from 'paper-ui'
import { ExclamationCircleIcon, PlusIcon, iconClassName } from 'paper-ui/icons'
import type { MouseEvent, ReactNode } from 'react'
import { allScopes, appsHref, clientType, connectedUsers, isActive, lastUsed, logCreditDisclosure, standing, type Read } from '../lib/oauth'
import type { AccountSearch } from '../lib/search'
import { AppList, ConnectionList, ConnectionPage, ConnectionSheet, LogCredit } from './AppsList'
import { ConfirmWrite, useConfirmWrite, useConfirmation, type ConfirmedWrite } from './Confirm'

export type Connections = IdentityOAuthConnectionList
export type Apps = IdentityOAuthAppList

const appLimit = 5

/** The router's link for the page header's back link, current only when the whole path and search match. */
const routerLink = ({ href, ...props }: NavigationLinkProps) => {
  // A query string goes in `search`, so the router matches the path when it preloads.
  const [to, query] = href.split('?')
  return <Link to={to} search={query ? Object.fromEntries(new URLSearchParams(query)) : undefined} activeOptions={{ exact: true }} {...props} />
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
  const flag = standing(status)
  return flag ? <span className="whitespace-nowrap"><span aria-hidden="true"> · </span><strong className="font-semibold text-danger">{flag}</strong></span> : null
}

/** A table of a few records on a card, from tablet width up. */
function AppsTable<Row>({ caption, columns, rows, getRowKey, empty }: {
  readonly caption: string
  readonly columns: readonly TableColumn<Row>[]
  readonly rows: readonly Row[]
  readonly getRowKey: (row: Row) => string
  readonly empty: string
}) {
  return (
    <Surface elevation="floating" className="p-0 max-tablet:hidden">
      <Table
        caption={caption}
        captionVisibility="screen-reader"
        columns={columns}
        rows={rows}
        getRowKey={getRowKey}
        emptyMessage={empty}
        // The card draws the outer edges, and every cell sits in its row's middle.
        tableClassName="border-y-0 [&_tbody>tr>*]:align-middle [&_tbody_tr:last-child]:border-b-0 [&_tbody_tr:last-child>*]:border-b-0"
      />
    </Surface>
  )
}

/** The actions column: its header names it for assistive tech only. */
const actionsColumn = <Row,>(cell: TableColumn<Row>['cell']): TableColumn<Row> => ({
  id: 'actions',
  header: <span className="sr-only">Actions</span>,
  align: 'end',
  cellClassName: 'whitespace-nowrap w-px',
  cell,
})

type OpenConnection = (id: string) => (event: MouseEvent<HTMLAnchorElement>) => void

function connectionColumns(readAt: number, remove: OpenConnection, credit: OpenConnection): readonly TableColumn<IdentityOAuthConnection>[] {
  return [
    {
      id: 'app',
      header: 'App',
      rowHeader: true,
      cellClassName: 'min-w-48',
      cell: connection => (
        <>
          <span className="block wrap-anywhere">{connection.app_name}</span>
          <span className="block text-metadata font-regular text-muted">by {connection.owner_display_name}<Standing status={connection.status} /></span>
          <LogCredit connection={connection} onCredit={credit(connection.app_id)} />
        </>
      ),
    },
    {
      id: 'access',
      header: 'Access',
      cell: connection => <span className="flex flex-wrap gap-1">{allScopes.filter(scope => connection.scopes.includes(scope)).map(scope => <ScopeName key={scope} scope={scope} />)}</span>,
    },
    {
      id: 'used',
      header: 'Last used',
      cellClassName: 'whitespace-nowrap',
      cell: connection => lastUsed(connection, readAt),
    },
    actionsColumn(connection => (
      <a href={`${appsHref}&remove=${connection.app_id}`} onClick={remove(connection.app_id)} className={buttonClassName({ variant: 'destructive-ghost' })}>
        Remove access<span className="sr-only"> for {connection.app_name}</span>
      </a>
    )),
  ]
}

function appColumns(remove: (id: string) => (event: MouseEvent<HTMLAnchorElement>) => void): readonly TableColumn<IdentityOAuthApp>[] {
  return [
    {
      id: 'app',
      header: 'App',
      rowHeader: true,
      cell: app => (
        <>
          <Link to="/apps/$id" params={{ id: app.id }} className="block wrap-anywhere">{app.name}</Link>
          <span className="block text-metadata font-regular text-muted">{clientType(app)}<Standing status={app.status} /></span>
        </>
      ),
    },
    { id: 'users', header: 'Users', cellClassName: 'whitespace-nowrap', cell: connectedUsers },
    actionsColumn(app => (
      <>
        {isActive(app.status) ? (
          <Link to="/apps/$id" params={{ id: app.id }} search={{ view: 'edit' }} className={buttonClassName({ variant: 'ghost' })}>
            Edit<span className="sr-only"> {app.name}</span>
          </Link>
        ) : null}
        <a href={`${appsHref}&delete=${app.id}`} onClick={remove(app.id)} className={buttonClassName({ variant: 'destructive-ghost' })}>
          Delete<span className="sr-only"> {app.name}</span>
        </a>
      </>
    )),
  ]
}

type ConfirmationProps = {
  readonly search: AccountSearch
  readonly onCancel: () => void
  readonly onDone: (message: string, heading: string) => Promise<void>
}

/** The open confirmation for a connected or owned app. */
function AppsConfirmation({ connection, app, credit, ...props }: ConfirmationProps & {
  readonly credit?: IdentityOAuthConnection
  readonly connection?: IdentityOAuthConnection
  readonly app?: IdentityOAuthApp
}) {
  if (credit?.log_attribution === false) return <AllowCredit key={credit.app_id} connection={credit} {...props} />
  if (connection) return <RemoveAccess key={connection.app_id} connection={connection} {...props} />
  return app ? <DeleteAppFromList key={app.id} app={app} {...props} /> : null
}

function AllowCredit({ connection, search, onCancel, onDone }: ConfirmationProps & { readonly connection: IdentityOAuthConnection }) {
  const { app_name: name } = connection
  const write = useConfirmWrite({
    operation: 'connection-credit',
    values: { app_id: connection.app_id },
    messageValues: { app_name: name },
    nativeError: search.form === 'connection-credit' ? search.error : undefined,
    onSuccess: () => onDone(`${name} will appear on new logs.`, 'connected-apps-heading'),
  })
  return (
    <ConfirmWrite
      write={write}
      title={`Show ${name} on new logs?`}
      confirm="Show app on logs"
      pendingLabel="Saving…"
      cancelHref={appsHref}
      onCancel={onCancel}
    >
      <p>{logCreditDisclosure(name)}</p>
      <p>Existing logs won’t change.</p>
    </ConfirmWrite>
  )
}

function RemoveAccess({ connection, search, onCancel, onDone }: ConfirmationProps & { readonly connection: IdentityOAuthConnection }) {
  const { app_name: name, scopes } = connection
  const write = useConfirmWrite({
    operation: 'connection-delete',
    values: { app_id: connection.app_id },
    messageValues: { app_name: name },
    nativeError: search.form === 'connection-delete' ? search.error : undefined,
    onSuccess: () => onDone(`You’ve removed access for ${name}.`, 'connected-apps-heading'),
  })
  return (
    <ConfirmWrite
      write={write}
      title={`Remove access for ${name}?`}
      confirm="Remove access"
      pendingLabel="Removing…"
      destructive
      cancelHref={appsHref}
      onCancel={onCancel}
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

function DeleteAppFromList({ app, search, onCancel, onDone }: ConfirmationProps & { readonly app: IdentityOAuthApp }) {
  const write = useConfirmWrite(appDelete(app, search.form === 'app-delete' ? search.error : undefined, () => onDone(`${app.name} deleted.`, 'your-apps-heading')))
  return <DeleteApp app={app} write={write} cancelHref={appsHref} onCancel={onCancel} />
}

/** The write that deletes an app. */
export const appDelete = (app: IdentityOAuthApp, nativeError: AccountSearch['error'], onSuccess: () => unknown) => ({
  operation: 'app-delete' as const,
  values: { id: app.id },
  messageValues: { app_name: app.name },
  nativeError,
  onSuccess,
})

/** Delete's confirmation, with the lines the app's users and permissions call for. */
export function DeleteApp({ app, write, cancelHref, onCancel }: {
  readonly app: IdentityOAuthApp
  readonly write: ConfirmedWrite
  readonly cancelHref: string
  readonly onCancel: () => void
}) {
  const users = app.connected_users
  return (
    <ConfirmWrite
      write={write}
      title={`Delete ${app.name}?`}
      confirm="Delete app"
      pendingLabel="Deleting…"
      destructive
      cancelHref={cancelHref}
      onCancel={onCancel}
    >
      {users ? <p>{users === 1 ? 'This will disconnect 1 user.' : `This will disconnect ${users} users.`}</p> : null}
      {app.scopes.includes('logs:write') ? <p>Deleting the app won’t delete the logs it added.</p> : null}
      <p>You can’t undo this.</p>
    </ConfirmWrite>
  )
}

/** Before hydration, and without JavaScript, Settings → Apps' open confirmation, or a connected app's details, is the whole page. */
export function AppsConfirmationPage({ connections, apps, search, readAt }: {
  readonly connections: readonly IdentityOAuthConnection[]
  readonly apps: Read<Apps>
  readonly search: AccountSearch
  readonly readAt: number
}) {
  const connection = connections.find(each => each.app_id === search.remove)
  const app = apps.status === 'ready' ? apps.data.apps.find(each => each.id === search.delete) : undefined
  const viewing = connections.find(each => each.app_id === search.app)
  const credit = connections.find(each => each.app_id === search.credit && each.log_attribution === false)
  if (!connection && !app && !credit) return viewing ? <ConnectionPage connection={viewing} readAt={readAt} /> : null
  return <AppsConfirmation credit={credit} connection={connection} app={app} search={search} onCancel={() => {}} onDone={async () => {}} />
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
  const crediting = useConfirmation(search.credit, closeUrl)
  const removing = useConfirmation(search.remove, closeUrl)
  const deleting = useConfirmation(search.delete, closeUrl)
  const viewing = useConfirmation(search.app, closeUrl)
  const own = apps.status === 'ready' ? apps.data.apps : []
  const full = own.length >= appLimit
  const done = async (message: string, heading: string) => {
    crediting.dismiss()
    removing.dismiss()
    deleting.dismiss()
    // The list reloads first, so it never shows the removed app again.
    await router.invalidate()
    await closeUrl()
    toast.add({ variant: 'success', description: message })
    // oxlint-disable-next-line paper/no-effect -- Move focus to the list after the closing modal has restored it to its trigger.
    requestAnimationFrame(() => {
      const target = document.getElementById(heading)
      if (!target) return
      target.tabIndex = -1
      target.focus()
    })
  }
  const close = () => { crediting.close(); removing.close(); deleting.close() }
  const fromSheet = (open: OpenConnection) => (event: MouseEvent<HTMLAnchorElement>) => {
    if (viewing.target) open(viewing.target)(event)
    if (event.defaultPrevented) viewing.close()
  }

  return (
    <div className="grid gap-10">
      {search.app_form_too_large ? (
        <Flash variant="danger" icon={<ExclamationCircleIcon className={iconClassName()} />}>
          The app form is too large. Nothing changed.
        </Flash>
      ) : null}
      <section aria-labelledby="connected-apps-heading" className="grid gap-3">
        <SectionHeading level={2} id="connected-apps-heading" title="Connected apps" className="mb-0" />
        <AppsTable caption="Connected apps" columns={connectionColumns(readAt, removing.opener, crediting.opener)} rows={connections} getRowKey={connection => connection.app_id} empty="No connected apps" />
        <ConnectionList connections={connections} readAt={readAt} open={viewing.opener} />
      </section>
      <section aria-labelledby="your-apps-heading" className="grid gap-3">
        <SectionHeading
          level={2}
          id="your-apps-heading"
          title="Your apps"
          className="mb-0"
          status={apps.status === 'ready' ? <span className="text-metadata text-muted">{own.length} of {appLimit}</span> : null}
          actions={full || apps.status !== 'ready'
            ? <Button disabled leadingIcon={<PlusIcon className={iconClassName('compact')} aria-hidden="true" />}>Create app</Button>
            : <Link to="/apps/new" className={buttonClassName()}><PlusIcon className={iconClassName('compact')} aria-hidden="true" />Create app</Link>}
        />
        {apps.status === 'ready' ? (
          <>
            <AppsTable caption="Your apps" columns={appColumns(deleting.opener)} rows={own} getRowKey={app => app.id} empty="No apps yet" />
            <AppList apps={own} />
          </>
        ) : <AppsUnavailable />}
        <p className="m-0"><a href="https://tadoku.github.io/tadoku/apps/">Developer documentation</a></p>
      </section>
      <ConnectionSheet
        connection={connections.find(each => each.app_id === viewing.target)}
        readAt={readAt}
        onClose={viewing.close}
        onRemove={fromSheet(removing.opener)}
        onCredit={fromSheet(crediting.opener)}
      />
      <AppsConfirmation
        credit={connections.find(each => each.app_id === crediting.target)}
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

