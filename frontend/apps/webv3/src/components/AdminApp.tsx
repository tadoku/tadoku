import { useQuery } from '@tanstack/react-query'
import { getRouteApi, useNavigate } from '@tanstack/react-router'
import {
  Button, EmptyState, Flash, Modal, PageHeader, buttonClassName, usePaperForm, useStore,
} from 'paper-ui'
import { ExclamationTriangleIcon, TrashIcon, iconClassName } from 'paper-ui/icons'
import { Fragment, useId, useRef, useState, type ReactNode } from 'react'
import {
  appQuery, appsHref, connectedLabel, orderedScopes, useModerateApp, type AdminAppDetail, type AppAction, type AppEvent,
  type ModerationResult,
} from '../lib/admin-apps'
import { reasonLimit } from '../lib/admin-users'
import { countLabel, formatDate, timeAgo, utcMinute } from '../lib/format'
import { failureMessage } from '../lib/result'
import { adminRefused } from './admin-refused'
import { statusLabels } from './AdminApps'
import { AdminDetail, InspectorRow, inspectorFootAction } from './AdminListDetail'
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

/** The status changes each status allows, the likeliest first and the irreversible Reject last. */
const statusActions: Record<AdminAppDetail['status'], AppAction[]> = {
  needs_review: ['approve', 'suspend', 'reject'],
  approved: ['suspend', 'reject'],
  suspended: ['unsuspend', 'reject'],
  rejected: [],
}

const statusDots: Record<AdminAppDetail['status'], string> = {
  needs_review: 'bg-warning',
  approved: 'bg-success',
  suspended: 'bg-danger',
  rejected: 'bg-muted',
}

const failures: Record<Extract<ModerationResult, { ok: false }>['reason'], string> = {
  'status-changed': 'Nothing changed: this app’s status changed since you opened it. Reload to see it.',
  rejected: 'Nothing changed. Check that the reason has at most 1,000 characters.',
  forbidden: adminRefused,
  'not-found': 'This app no longer exists. Nothing changed.',
  unavailable: 'The API didn’t confirm the change, so it may or may not be saved. Reload to check before trying again.',
}

/**
 * One app: its facts in the order a review needs them, then its history, with everything that changes it in the
 * inspector: its status with the changes that status allows, and its deletion at the foot. Below `lg` it links back to
 * the list.
 */
export function AdminApp({ id }: { id: string }) {
  const { status, q } = route.useSearch()
  const { today } = route.useLoaderData()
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
  const ago = (timestamp: string) => <time dateTime={timestamp}>{timeAgo(timestamp, today)}</time>
  const use = [
    connectedLabel(data),
    data.lastUsedAt ? <>last used {ago(data.lastUsedAt)}</> : 'never used',
    data.logsThisWeek ? `${countLabel(data.logsThisWeek, 'log')} added this week` : null,
  ].filter(Boolean)
  const facts: { label: string; value: ReactNode }[] = [
    {
      label: 'Access',
      value: (
        <ul aria-label="Access" className="m-0 grid list-none gap-0.5 p-0">
          {orderedScopes(data.scopes).map(scope => scope === 'logs:write' ? (
            <li key={scope} className="flex items-center gap-1.5 font-semibold text-warning">
              <code className="font-mono text-sm">{scope}</code>
              <ExclamationTriangleIcon className={iconClassName('compact')} aria-hidden="true" />
            </li>
          ) : <li key={scope}><code className="font-mono text-sm">{scope}</code></li>)}
        </ul>
      ),
    },
    {
      label: 'Owner',
      value: <>
        <AppLink href={`/admin/users/${data.owner.id}`} className="font-semibold wrap-anywhere text-link underline underline-offset-link hover:text-link-hover">
          {data.owner.name}
        </AppLink> · joined {ago(data.ownerJoinedAt)}
      </>,
    },
    { label: 'Runs on', value: data.hasSecret ? 'Its owner’s server' : 'People’s devices' },
    // An app on people's devices returns to them through built-in callbacks, so only extra URLs say anything.
    ...(data.redirectUris.length || data.hasSecret ? [{
      label: 'Redirects to',
      value: data.redirectUris.length ? (
        <ul className="m-0 grid list-none gap-0.5 p-0">{data.redirectUris.map(uri => <li key={uri} className="wrap-anywhere">{uri}</li>)}</ul>
      ) : 'No redirect URLs',
    }] : []),
    // Rejecting ends every connection for good.
    ...(data.status === 'rejected' ? [] : [{ label: 'Use', value: use.map((part, index) => <Fragment key={index}>{index ? ' · ' : null}{part}</Fragment>) }]),
    { label: 'Created', value: <>{day(data.createdAt)} · {ago(data.createdAt)}</> },
    { label: 'Client ID', value: <ClientId key={data.id} id={data.clientId} /> },
  ]

  return (
    <AdminDetail
      label="App sections"
      header={(
        <PageHeader
          title={data.name}
          backLink={{ href: backHref, label: 'Applications' }}
          renderLink={renderLink}
          classNames={{ root: 'mb-6', back: 'lg:hidden', title: 'text-section leading-section tracking-section' }}
        />
      )}
      inspector={{
        label: 'App',
        rows: (
          <InspectorRow label="Status">
            <p className="m-0 flex items-center gap-2 font-semibold">
              <span aria-hidden="true" className={`size-2 shrink-0 rounded-pill ${statusDots[data.status]}`} />
              {statusLabels[data.status]}
            </p>
            {data.moderation ? <p className="m-0 text-sm text-muted wrap-anywhere">“{data.moderation.reason}” · {day(data.moderation.at)}</p> : null}
            {statusActions[data.status].length ? (
              <div className="grid gap-2 pt-3">
                {statusActions[data.status].map(action => <ModerationDialog key={`${action}-${data.id}`} app={data} action={action} />)}
              </div>
            ) : null}
          </InspectorRow>
        ),
        foot: <ModerationDialog key={`delete-${data.id}`} app={data} action="delete" />,
      }}
    >
      <div className="grid max-w-measure-footnote gap-8">
        <dl className="m-0 grid">
          {facts.map(fact => (
            <div key={fact.label} className="grid gap-x-4 gap-y-0.5 border-b border-rule py-3 first:pt-0 last:border-b-0 sm:grid-cols-facts-inline sm:items-baseline">
              <dt className="text-sm text-muted sm:text-base">{fact.label}</dt>
              <dd className="m-0 min-w-0">{fact.value}</dd>
            </div>
          ))}
        </dl>
        <section aria-labelledby="app-history" className="grid gap-2">
          <h2 id="app-history" className="m-0 text-base font-semibold">History</h2>
          <ol aria-label="History" className="m-0 grid list-none divide-y divide-rule border-t border-rule p-0">
            {data.history.map((event, index) => (
              <li key={event.id} className="grid grid-cols-content-end items-baseline gap-x-4 gap-y-1 py-2.5 text-sm">
                <p className="m-0 wrap-anywhere"><span className="font-semibold">{eventLabels[event.action]}</span> by {event.actor.name ?? 'Deleted user'}</p>
                <time dateTime={event.occurredAt} className="text-metadata tabular-nums text-muted">{utcMinute(event.occurredAt)}</time>
                {/* The newest event of a suspended or rejected app is that decision, whose reason the inspector shows. */}
                {event.reason && !(index === 0 && data.moderation) ? <p className="col-span-full m-0 text-muted wrap-anywhere">“{event.reason}”</p> : null}
              </li>
            ))}
          </ol>
        </section>
      </div>
    </AdminDetail>
  )
}

/** The client ID with a Copy action; its "Copied" lasts until the action loses focus, a failure until the next try. */
function ClientId({ id }: { id: string }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  // Without a clipboard (an insecure page) writeText isn't there to call, so the call itself sits in the promise.
  const copyId = () => Promise.resolve().then(() => navigator.clipboard.writeText(id)).then(() => setCopy('copied'), () => setCopy('failed'))

  return (
    <span className="flex flex-wrap items-baseline gap-x-3">
      <code className="font-mono text-sm wrap-anywhere">{id}</code>
      <Button variant="link" onClick={() => void copyId()} onBlur={() => setCopy(state => state === 'copied' ? 'idle' : state)}>
        {copy === 'copied' ? 'Copied' : 'Copy'}
      </Button>
      <span role="status" className={copy === 'failed' ? 'basis-full text-sm text-danger' : 'sr-only'}>
        {copy === 'copied' ? 'Client ID copied' : copy === 'failed' ? 'Couldn’t copy. Select the client ID to copy it.' : ''}
      </span>
    </span>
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
  const consequence = useId()
  const cancel = useRef<HTMLButtonElement>(null)
  const copy = actions[action]
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const form = usePaperForm({
    defaultValues: { reason: '' },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const result = await moderate({ appId: app.id, action, reason: value.reason.trim() })
      if (!result.ok) return setFailure(failureMessage(failures, result.reason))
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
      ) : <Button fullWidth variant={action === 'approve' || action === 'unsuspend' ? 'default' : 'outline'}>{copy.trigger}</Button>}
      open={open}
      onOpenChange={changeOpen}
      title={copy.title(app.name)}
      initialFocus={copy.hint ? undefined : cancel}
      footer={{
        kind: 'custom',
        content: <>
          <Button ref={cancel} variant="outline" aria-describedby={consequence} disabled={pending} onClick={() => changeOpen(false)}>Cancel</Button>
          <Button type="submit" form={formId} variant={copy.destructive ? 'destructive' : 'default'} disabled={pending}>
            {pending ? copy.pending : copy.confirm}
          </Button>
        </>,
      }}
    >
      <form.AppForm>
        <form.Form id={formId} className="grid gap-4">
          <p id={consequence} className="m-0">{copy.body(app.name)}</p>
          {copy.hint ? (
            <form.AppField name="reason" validators={{ onSubmit: ({ value }) => reasonProblem(value) }}>
              {field => <field.TextArea label="Reason" hint={copy.hint} aria-describedby={consequence} required rows={3} disabled={pending} />}
            </form.AppField>
          ) : null}
          {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
        </form.Form>
      </form.AppForm>
    </Modal>
  )
}
