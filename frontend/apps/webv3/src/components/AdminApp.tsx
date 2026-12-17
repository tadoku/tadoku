import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import { Button, EmptyState, Flash, Modal, PageHeader, SectionHeading, StatusTag, Surface, buttonClassName, usePaperForm, useStore } from 'paper-ui'
import { TrashIcon, iconClassName } from 'paper-ui/icons'
import { useId, useState, type ReactNode } from 'react'
import { appQuery, appsHref, connectedLabel, permissions, useModerateApp, type AdminAppDetail, type AppAction, type AppEvent, type ModerationResult } from '../lib/admin-apps'
import { reasonLimit } from '../lib/admin-users'
import { formatDate, numberFormat, utcMinute } from '../lib/format'
import { adminRefused } from './admin-refused'
import { statusTags } from './AdminApps'
import { AdminDetail, InspectorAction, InspectorRow, inspectorFootAction } from './AdminListDetail'
import { IdRow } from './AdminUserActions'
import { AppLink, renderLink } from './router-link'

const route = getRouteApi('/admin/apps')

const day = (timestamp: string) => formatDate(timestamp.slice(0, 10))

const eventLabels: Record<AppEvent['action'], string> = {
  create_oauth_app: 'Created',
  update_oauth_app: 'Settings changed',
  regenerate_oauth_app_secret: 'Client secret replaced',
  approve_oauth_app: 'Approved',
  suspend_oauth_app: 'Suspended',
  unsuspend_oauth_app: 'Unsuspended',
  reject_oauth_app: 'Rejected',
}

/** Each action's dialog. `hint` is the reason field's hint; approve takes no reason. */
const actions: Record<AppAction, {
  trigger: string
  title: (app: string) => string
  body: (app: string) => string
  hint?: string
  confirm: string
  pending: string
  destructive: boolean
}> = {
  approve: {
    trigger: 'Approve…',
    title: app => `Approve ${app}?`,
    body: () => 'This removes the 25-user limit. People will no longer see “Not reviewed by Tadoku” when they connect.',
    confirm: 'Approve app',
    pending: 'Approving…',
    destructive: false,
  },
  suspend: {
    trigger: 'Suspend…',
    title: app => `Suspend ${app}?`,
    body: app => `${app} will lose access to all connected accounts right away. No one can connect while it’s suspended.`,
    hint: 'Shown to the app owner and kept in the audit log.',
    confirm: 'Suspend app',
    pending: 'Suspending…',
    destructive: true,
  },
  unsuspend: {
    trigger: 'Unsuspend…',
    title: app => `Unsuspend ${app}?`,
    body: app => `${app} gets its access to connected accounts back, and people can connect again.`,
    hint: 'Kept in the audit log.',
    confirm: 'Unsuspend app',
    pending: 'Unsuspending…',
    destructive: false,
  },
  reject: {
    trigger: 'Reject…',
    title: app => `Reject ${app}?`,
    body: app => `${app} loses every connected account for good. No one can connect to it again.`,
    hint: 'Shown to the app owner and kept in the audit log.',
    confirm: 'Reject app',
    pending: 'Rejecting…',
    destructive: true,
  },
  delete: {
    trigger: 'Delete app…',
    title: app => `Delete ${app}?`,
    body: app => `${app} and all its connections are removed. Logs it added stay.`,
    hint: 'Kept in the audit log.',
    confirm: 'Delete app',
    pending: 'Deleting…',
    destructive: true,
  },
}

/** The actions each status allows, besides Delete, which every status allows. */
const statusActions: Record<AdminAppDetail['status'], AppAction[]> = {
  needs_review: ['approve', 'suspend', 'reject'],
  approved: ['suspend', 'reject'],
  suspended: ['unsuspend', 'reject'],
  rejected: [],
}

const failures: Record<Extract<ModerationResult, { ok: false }>['reason'], string> = {
  'status-changed': 'Nothing changed: this app’s status changed since you opened it. Reload to see it.',
  rejected: 'Nothing changed. Check that the reason has at most 1,000 characters.',
  forbidden: adminRefused,
  'not-found': 'This app no longer exists. Nothing changed.',
  unavailable: 'The API didn’t confirm the change, so it may or may not be saved. Reload to check before trying again.',
}

/**
 * One app: its permissions, setup, use and history, with its status, owner and client ID in the inspector, the status
 * changes its status allows, and its deletion at the inspector's foot. Below `lg` it links back to the list.
 */
export function AdminApp({ id }: { id: string }) {
  const { status, q } = route.useSearch()
  const app = useQuery(appQuery(id))
  const backHref = appsHref({ status, q })

  if (!app.data) return null
  if (app.data.kind !== 'found') {
    const missing = app.data.kind === 'not-found'
    return (
      <AdminDetail label="App sections">
        <EmptyState
          headingLevel={1}
          title={missing ? 'App not found' : 'This app couldn’t be loaded'}
          actions={<>
            {missing ? null : <Button loading={app.isFetching} onClick={() => void app.refetch()}>Try again</Button>}
            <AppLink href={backHref} className={buttonClassName({ variant: 'outline' })}>Back to applications</AppLink>
          </>}
        />
      </AdminDetail>
    )
  }

  const data = app.data.data
  const tag = statusTags[data.status]
  return (
    <AdminDetail
      label="App sections"
      header={(
        <PageHeader
          title={data.name}
          status={<StatusTag tone={tag.tone}>{tag.label}</StatusTag>}
          lead={`by ${data.owner.name}`}
          backLink={{ href: backHref, label: 'Applications' }}
          renderLink={renderLink}
          classNames={{ back: 'lg:hidden', title: 'text-section leading-section tracking-section' }}
        />
      )}
      inspector={{
        label: 'App',
        rows: <>
          <InspectorRow label="Status">
            <p className="m-0 font-semibold">{tag.label}</p>
            {data.moderation ? <p className="m-0 text-sm text-muted wrap-anywhere">“{data.moderation.reason}” · {day(data.moderation.at)}</p> : null}
            {statusActions[data.status].length ? (
              <div className="flex flex-wrap gap-x-4 gap-y-1">
                {statusActions[data.status].map(action => <ModerationDialog key={`${action}-${data.id}`} app={data} action={action} />)}
              </div>
            ) : null}
          </InspectorRow>
          <InspectorRow label="Owner">
            <AppLink href={`/admin/users/${data.owner.id}`} className="font-semibold wrap-anywhere">{data.owner.name}</AppLink>
            <p className="m-0 text-sm text-muted">Joined {day(data.ownerJoinedAt)}</p>
          </InspectorRow>
          <IdRow key={`client-${data.id}`} id={data.clientId} label="Client ID" />
        </>,
        foot: <ModerationDialog key={`delete-${data.id}`} app={data} action="delete" />,
      }}
    >
      <div className="grid gap-6">
        <Surface as="section" aria-labelledby="app-permissions" className="grid gap-3 p-record-inset">
          <SectionHeading level={2} id="app-permissions" title="Permissions" />
          <ul className="m-0 grid gap-1 ps-5">
            {permissions(data.scopes).map(words => <li key={words}>{words}</li>)}
          </ul>
        </Surface>
        <Surface as="section" aria-labelledby="app-setup" className="grid gap-3 p-record-inset">
          <SectionHeading level={2} id="app-setup" title="Setup" />
          <Facts facts={[
            ['Client secret', data.hasSecret ? 'Yes' : 'No'],
            ['Redirect URLs', data.redirectUris.length ? (
              <ul className="m-0 grid list-none gap-1 p-0">{data.redirectUris.map(uri => <li key={uri} className="wrap-anywhere font-mono text-sm">{uri}</li>)}</ul>
            ) : 'None'],
            ['Created', day(data.createdAt)],
          ]} />
        </Surface>
        <Surface as="section" aria-labelledby="app-use" className="grid gap-3 p-record-inset">
          <SectionHeading level={2} id="app-use" title="Use" />
          <Facts facts={[
            ['Users connected', connectedLabel(data)],
            ['Last used', data.lastUsedAt ? utcMinute(data.lastUsedAt) : 'Never'],
            ['Logs added this week', numberFormat.format(data.logsThisWeek)],
          ]} />
        </Surface>
        <Surface as="section" aria-labelledby="app-history" className="grid gap-3 p-record-inset">
          <SectionHeading level={2} id="app-history" title="History" />
          <ol aria-label="History" className="m-0 grid list-none divide-y divide-rule border-y border-rule p-0">
            {data.history.map(event => (
              <li key={event.id} className="grid gap-1 py-3">
                <p className="m-0"><span className="font-semibold">{eventLabels[event.action]}</span> by {event.actor.name ?? 'Deleted user'}</p>
                <p className="m-0 text-metadata text-muted">{utcMinute(event.occurredAt)}</p>
                {event.reason ? <p className="m-0 text-sm wrap-anywhere">“{event.reason}”</p> : null}
              </li>
            ))}
          </ol>
        </Surface>
      </div>
    </AdminDetail>
  )
}

function Facts({ facts }: { facts: [string, ReactNode][] }) {
  return (
    <dl className="m-0 grid gap-3">
      {facts.map(([term, value]) => (
        <div key={term} className="grid gap-0.5">
          <dt className="text-sm text-muted">{term}</dt>
          <dd className="m-0 min-w-0">{value}</dd>
        </div>
      ))}
    </dl>
  )
}

const reasonProblem = (reason: string) => {
  const length = Array.from(reason.trim()).length
  if (length === 0) return 'Enter a reason.'
  if (length > reasonLimit) return 'The reason can be at most 1,000 characters.'
  return undefined
}

/** One status change or the deletion, confirmed in a dialog that asks for a reason for every action but approve. */
function ModerationDialog({ app, action }: { app: AdminAppDetail; action: AppAction }) {
  const moderate = useModerateApp()
  const navigate = useNavigate()
  const { status, q } = route.useSearch()
  const formId = useId()
  const copy = actions[action]
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const form = usePaperForm({
    defaultValues: { reason: '' },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const result = await moderate({ appId: app.id, action, reason: value.reason.trim() })
      if (!result.ok) return setFailure(failures[result.reason])
      setOpen(false)
      if (action === 'delete') await navigate({ href: appsHref({ status, q }) })
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const changeOpen = (next: boolean) => {
    if (pending) return
    if (next) {
      form.reset()
      setFailure(null)
    }
    setOpen(next)
  }

  return (
    <Modal
      trigger={action === 'delete' ? (
        <Button variant="destructive-ghost" className={inspectorFootAction} leadingIcon={<TrashIcon className={iconClassName('compact')} />}>
          {copy.trigger}
        </Button>
      ) : <InspectorAction>{copy.trigger}</InspectorAction>}
      open={open}
      onOpenChange={changeOpen}
      title={copy.title(app.name)}
      footer={{
        kind: 'custom',
        content: <>
          <Button variant="outline" disabled={pending} onClick={() => changeOpen(false)}>Cancel</Button>
          <Button type="submit" form={formId} variant={copy.destructive ? 'destructive' : 'default'} disabled={pending}>
            {pending ? copy.pending : copy.confirm}
          </Button>
        </>,
      }}
    >
      <form.AppForm>
        <form.Form id={formId} className="grid gap-4">
          <p className="m-0">{copy.body(app.name)}</p>
          {copy.hint ? (
            <form.AppField name="reason" validators={{ onSubmit: ({ value }) => reasonProblem(value) }}>
              {field => <field.TextArea label="Reason" hint={copy.hint} required rows={3} disabled={pending} />}
            </form.AppField>
          ) : null}
          {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
        </form.Form>
      </form.AppForm>
    </Modal>
  )
}
