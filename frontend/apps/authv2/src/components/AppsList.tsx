import { Link } from '@tanstack/react-router'
import type { IdentityOAuthApp, IdentityOAuthConnection } from 'api-client'
import { DescriptionList, Drawer, Surface, buttonClassName, listRows, type DescriptionListItem } from 'paper-ui'
import { ChevronRightIcon, iconClassName } from 'paper-ui/icons'
import { useState, type MouseEvent, type ReactNode } from 'react'
import { appsHref, connectedUsers, lastUsed, standing } from '../lib/oauth'
import { CardPage } from '../patterns/CardPage'

type Opener = (event: MouseEvent<HTMLAnchorElement>) => void

/** What a connection may do with the profile and with logs, in words, and when it last did. */
function access(connection: IdentityOAuthConnection, readAt: number): DescriptionListItem[] {
  const { scopes } = connection
  const logs = [scopes.includes('logs:read') && 'Read', scopes.includes('logs:write') && 'Edit'].filter(Boolean)
  return [
    ...(scopes.includes('profile:read') ? [{ label: 'Profile', value: 'Read' }] : []),
    ...(logs.length ? [{ label: 'Logs', value: logs.length > 1 ? 'Read and edit' : logs[0] }] : []),
    { label: 'Last used', value: lastUsed(connection, readAt) },
  ]
}

const byOwner = (connection: IdentityOAuthConnection) => {
  const flag = standing(connection.status)
  return <>by {connection.owner_display_name}{flag ? <><span aria-hidden="true"> · </span><span className="sr-only">, </span><strong className="font-semibold text-danger">{flag}</strong></> : null}</>
}

/** A phone's list of records on a card: each row a link with the record's name and one fact. */
function PhoneList<Row>({ rows, getRowKey, empty, row }: {
  readonly rows: readonly Row[]
  readonly getRowKey: (row: Row) => string
  readonly empty: string
  readonly row: (row: Row, content: (name: string, fact: ReactNode) => ReactNode) => ReactNode
}) {
  const slots = listRows()
  const content = (name: string, fact: ReactNode) => (
    <>
      <span className="min-w-0 flex-auto font-semibold">{name}</span>
      <span className="sr-only">, </span>
      <span className="whitespace-nowrap text-metadata text-muted">{fact}</span>
      <ChevronRightIcon className={iconClassName('compact')} aria-hidden="true" />
    </>
  )
  return (
    <Surface elevation="floating" className="tablet:hidden">
      {rows.length ? (
        <ul className={slots.root()}>{rows.map(each => <li key={getRowKey(each)} className={slots.item()}>{row(each, content)}</li>)}</ul>
      ) : <p className="m-0 text-muted">{empty}</p>}
    </Surface>
  )
}

const flagged = (status: IdentityOAuthApp['status']) => {
  const flag = standing(status)
  return flag ? <strong className="font-semibold text-danger">{flag}</strong> : null
}

/** Connected apps on a phone: each row opens its app's sheet, or without JavaScript its page. */
export function ConnectionList({ connections, readAt, open }: {
  readonly connections: readonly IdentityOAuthConnection[]
  readonly readAt: number
  readonly open: (id: string) => Opener
}) {
  return (
    <PhoneList
      rows={connections}
      getRowKey={connection => connection.app_id}
      empty="No connected apps"
      row={(connection, content) => (
        <a href={`${appsHref}&app=${connection.app_id}`} onClick={open(connection.app_id)} className="flex min-h-control items-center gap-3 text-ink no-underline">
          {content(connection.app_name, flagged(connection.status) ?? lastUsed(connection, readAt))}
        </a>
      )}
    />
  )
}

/** Your apps on a phone: each row opens the app's page. */
export function AppList({ apps }: { readonly apps: readonly IdentityOAuthApp[] }) {
  return (
    <PhoneList
      rows={apps}
      getRowKey={app => app.id}
      empty="No apps yet"
      row={(app, content) => (
        <Link to="/apps/$id" params={{ id: app.id }} className="flex min-h-control items-center gap-3 text-ink no-underline">{content(app.name, flagged(app.status) ?? connectedUsers(app))}</Link>
      )}
    />
  )
}

export function LogCredit({ connection, onCredit }: { readonly connection: IdentityOAuthConnection; readonly onCredit?: Opener }) {
  if (connection.log_attribution === undefined) return null
  if (connection.log_attribution) return <span className="block text-metadata text-muted">Shown on new logs</span>
  return (
    <a href={`${appsHref}&credit=${connection.app_id}`} onClick={onCredit} className="block text-ui">
      Show app on logs<span className="sr-only"> for {connection.app_name}</span>
    </a>
  )
}

const removeHref = (connection: IdentityOAuthConnection) => `${appsHref}&remove=${connection.app_id}`

/** A connected app's details and Remove access, in a sheet from the foot of a phone's screen. */
export function ConnectionSheet({ connection, readAt, onClose, onCredit, onRemove }: {
  readonly connection?: IdentityOAuthConnection
  readonly readAt: number
  readonly onClose: () => void
  readonly onCredit: Opener
  readonly onRemove: Opener
}) {
  // The last app shown stays in the sheet while it slides away.
  const [shown, setShown] = useState(connection)
  if (connection && connection !== shown) setShown(connection)
  const sheet = connection ?? shown
  return (
    <Drawer
      placement="bottom"
      open={Boolean(connection)}
      onOpenChange={open => { if (!open) onClose() }}
      title={sheet?.app_name}
      description={sheet ? byOwner(sheet) : undefined}
      footer={sheet ? (
        <a href={removeHref(sheet)} onClick={onRemove} className={buttonClassName({ variant: 'destructive', className: 'w-full' })}>Remove access</a>
      ) : null}
    >
      {sheet ? <DescriptionList layout="inline" items={access(sheet, readAt)} className="[&>div]:grid-cols-mark-label [&>div]:gap-x-3 [&>div]:border-b-0 [&>div]:py-0.5 [&_dt]:min-w-22 [&_dd]:text-body [&_dd]:leading-body" /> : null}
      {sheet ? <LogCredit connection={sheet} onCredit={onCredit} /> : null}
    </Drawer>
  )
}

/** Without JavaScript, a connected app's details are their own page. */
export function ConnectionPage({ connection, readAt }: { readonly connection: IdentityOAuthConnection; readonly readAt: number }) {
  return (
    <CardPage title={connection.app_name} lead={byOwner(connection)}>
      <DescriptionList layout="inline" items={access(connection, readAt)} className="[&>div]:grid-cols-mark-label [&>div]:gap-x-3 [&>div]:border-b-0 [&>div]:py-0.5 [&_dt]:min-w-22 [&_dd]:text-body [&_dd]:leading-body" />
      <LogCredit connection={connection} />
      <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3 *:shrink-0">
        <a href={appsHref} className={buttonClassName({ variant: 'ghost' })}>Close</a>
        <a href={removeHref(connection)} className={buttonClassName({ variant: 'destructive' })}>Remove access</a>
      </div>
    </CardPage>
  )
}
