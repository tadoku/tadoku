import { useStore } from '@tanstack/react-form'
import { Button, Flash, SectionHeading, usePaperForm } from 'paper-ui'
import { useState, type ReactNode } from 'react'
import {
  reasonLimit,
  useChangeRole,
  useFileDeletion,
  type AdminUser,
  type DeletionOutcome,
  type DeletionRefusal,
  type RoleChangeResult,
} from '../lib/admin-users'
import { adminRefused } from './admin-refused'

const reasonProblem = (reason: string) => {
  const length = Array.from(reason.trim()).length
  if (length === 0) return 'Enter a reason.'
  if (length > reasonLimit) return 'The reason can be at most 1,000 characters.'
  return undefined
}

/** An inspector section, named by its heading. */
function InspectorSection({ id, title, children }: { id: string; title: string; children: ReactNode }) {
  return (
    <section aria-labelledby={id} className="grid min-w-0 content-start gap-4">
      <SectionHeading level={2} id={id} title={title} className="mb-0" />
      {children}
    </section>
  )
}

const roleFailures: Record<Extract<RoleChangeResult, { ok: false }>['reason'], string> = {
  forbidden: adminRefused,
  'not-found': 'This account no longer exists.',
  unavailable: 'The change couldn’t be saved. Try again.',
}

/** Bans the account, or lifts its ban, with a reason for the audit log. Administrators are never banned here. */
export function AccessSection({ user }: { user: AdminUser }) {
  const [open, setOpen] = useState(false)
  const [done, setDone] = useState<string | null>(null)
  const banned = user.role === 'banned'

  return (
    <InspectorSection id="admin-user-access" title="Access">
      {done ? <Flash variant="success" role="status">{done}</Flash> : null}
      {user.role === 'admin' ? (
        <p className="m-0 text-sm text-muted">Administrators can’t be banned here.</p>
      ) : open ? (
        <RoleChangeForm user={user} onCancel={() => setOpen(false)} onChanged={message => { setOpen(false); setDone(message) }} />
      ) : (
        <Button variant={banned ? 'outline' : 'destructive-ghost'} className="justify-self-start" onClick={() => { setDone(null); setOpen(true) }}>
          {banned ? 'Unban user' : 'Ban user'}
        </Button>
      )}
    </InspectorSection>
  )
}

function RoleChangeForm({ user, onCancel, onChanged }: { user: AdminUser; onCancel: () => void; onChanged: (message: string) => void }) {
  const changeRole = useChangeRole()
  const [failure, setFailure] = useState<string | null>(null)
  const banning = user.role !== 'banned'
  const name = user.displayName || 'this user'
  const form = usePaperForm({
    defaultValues: { reason: '' },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const result = await changeRole({ userId: user.id, to: banning ? 'banned' : 'user', reason: value.reason.trim() })
      if (result.ok) onChanged(banning ? 'User banned.' : 'Ban lifted.')
      else setFailure(roleFailures[result.reason])
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)

  return (
    <form.AppForm>
      <form.Form className="grid gap-4">
        <p className="m-0">
          {banning ? `Ban ${name}? They will no longer be able to use Tadoku.` : `Unban ${name}? They will be able to use Tadoku again.`}
        </p>
        <form.AppField name="reason" validators={{ onSubmit: ({ value }) => reasonProblem(value) }}>
          {field => <field.TextArea label="Reason" hint="Kept in the audit log." required rows={4} disabled={pending} />}
        </form.AppField>
        {failure ? <div ref={reveal}><Flash variant="danger" role="alert">{failure}</Flash></div> : null}
        <div className="flex flex-wrap justify-end gap-inline">
          <Button variant="ghost" disabled={pending} onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant={banning ? 'destructive' : 'default'} disabled={pending}>
            {pending ? (banning ? 'Banning…' : 'Unbanning…') : banning ? 'Ban user' : 'Unban user'}
          </Button>
        </div>
      </form.Form>
    </form.AppForm>
  )
}

const refusalMessages: Record<DeletionRefusal, string> = {
  confirmation_mismatch: 'That address does not match the account’s email address. Nothing was changed.',
  admin_account: 'This account is an administrator. Remove the admin role first.',
  account_deletion_in_progress: 'A deletion for this account is already filed. Nothing was changed.',
  not_found: 'This account no longer exists. It may already be deleted.',
  rejected: 'The request was rejected. Check the email address and that the reason has 1–1,000 characters.',
  unauthorized: 'Your session has expired. Log in again and retry.',
  forbidden: adminRefused,
  unavailable: 'The API did not confirm the filing, so the deletion may or may not be filed. Trying again is safe: '
    + 'it files the deletion or says that it is already filed or the account no longer exists.',
}

/** Scrolls a message into view once it appears: the form can reach below the screen, with the message at its foot. */
const reveal = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: 'nearest' })

const sameAddress = (typed: string, stored: string) => typed.trim().toLowerCase() === stored.trim().toLowerCase()

/** Files the account's deletion. Administrators' accounts can't be deleted until they lose the role. */
export function DangerZoneSection({ user }: { user: AdminUser }) {
  const [open, setOpen] = useState(false)
  const [filed, setFiled] = useState(false)

  return (
    <InspectorSection id="admin-user-danger" title="Danger zone">
      {filed ? (
        <Flash variant="success" role="status">Deletion filed. The account is locked.</Flash>
      ) : user.role === 'admin' ? (
        <p className="m-0 text-sm text-muted">Remove the admin role before deleting this account.</p>
      ) : open ? (
        <DeleteAccountForm user={user} onCancel={() => setOpen(false)} onFiled={() => setFiled(true)} />
      ) : (
        <Button variant="destructive-ghost" className="justify-self-start" onClick={() => setOpen(true)}>Delete account…</Button>
      )}
    </InspectorSection>
  )
}

/** Files the deletion once the administrator retypes the account's email address and gives a reason. */
function DeleteAccountForm({ user, onCancel, onFiled }: { user: AdminUser; onCancel: () => void; onFiled: () => void }) {
  const fileDeletion = useFileDeletion()
  const [outcome, setOutcome] = useState<DeletionOutcome | null>(null)
  const form = usePaperForm({
    defaultValues: { email: '', reason: '' },
    onSubmit: async ({ value }) => {
      const result = await fileDeletion({ userId: user.id, email: value.email, reason: value.reason.trim() })
      if (result.kind === 'filed') onFiled()
      else setOutcome(result)
    },
  })
  // An edit clears its field's blur error, which would otherwise vanish on the next press and move the buttons from under it.
  const edited = ({ fieldApi }: { fieldApi: { setErrorMap: (errors: { onBlur: undefined }) => void } }) => {
    setOutcome(null)
    fieldApi.setErrorMap({ onBlur: undefined })
  }
  const pending = useStore(form.store, state => state.isSubmitting)
  const ready = useStore(form.store, state => sameAddress(state.values.email, user.email) && !reasonProblem(state.values.reason))

  return (
    <form.AppForm>
      <form.Form className="grid gap-4 [&_p]:m-0">
        <p>
          Delete the account of <strong>{user.displayName || 'this user'}</strong>? This cannot be undone. The account is
          locked at once and its data is deleted in the background.
        </p>
        <ul className="m-0 grid gap-2 ps-5 text-sm">
          <li>Deleted: sign-in, sessions, the email address, logs outside finished contests and registrations in unfinished contests.</li>
          <li>
            Kept: logs in finished contests, anonymised as “Deleted participant” without descriptions or tags, and
            contests the user owns, shown under “Deleted organizer”.
          </li>
        </ul>
        <form.AppField
          name="email"
          listeners={{ onChange: edited }}
          validators={{
            onBlur: ({ value }) => value.trim() === '' ? 'Enter the account’s email address.'
              : sameAddress(value, user.email) ? undefined : 'This does not match the account’s email address.',
          }}
        >
          {field => (
            <field.Input
              label="Type the account’s email address to confirm"
              autoComplete="off"
              autoCapitalize="off"
              spellCheck={false}
              disabled={pending}
            />
          )}
        </form.AppField>
        <form.AppField
          name="reason"
          listeners={{ onChange: edited }}
          validators={{ onBlur: ({ value }) => reasonProblem(value) }}
        >
          {field => (
            <field.TextArea
              label="Reason"
              hint="Kept in the audit log. Leave out the email address and display name."
              rows={3}
              disabled={pending}
            />
          )}
        </form.AppField>
        {outcome?.kind === 'refused' ? <div ref={reveal}><Flash variant="danger" role="alert">{refusalMessages[outcome.reason]}</Flash></div> : null}
        <div className="flex flex-wrap justify-end gap-inline">
          <Button variant="ghost" disabled={pending} onClick={onCancel}>Cancel</Button>
          <Button type="submit" variant="destructive" disabled={!ready || pending}>
            {pending ? 'Filing deletion…' : 'Delete account'}
          </Button>
        </div>
      </form.Form>
    </form.AppForm>
  )
}
