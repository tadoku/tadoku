import { useStore } from '@tanstack/react-form'
import { Button, Flash, Modal, usePaperForm } from 'paper-ui'
import { useState } from 'react'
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

const roleFailures: Record<Extract<RoleChangeResult, { ok: false }>['reason'], string> = {
  forbidden: adminRefused,
  'not-found': 'This account no longer exists.',
  unavailable: 'The change couldn’t be saved. Try again.',
}

/** Bans the account, or lifts its ban, with a reason for the audit log. */
export function RoleChangeDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const changeRole = useChangeRole()
  const [failure, setFailure] = useState<string | null>(null)
  const banning = user.role !== 'banned'
  const name = user.displayName || 'this user'
  const form = usePaperForm({
    defaultValues: { reason: '' },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const result = await changeRole({ userId: user.id, to: banning ? 'banned' : 'user', reason: value.reason.trim() })
      if (result.ok) onClose()
      else setFailure(roleFailures[result.reason])
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)

  return (
    <Modal
      open
      onOpenChange={next => { if (!next && !pending) onClose() }}
      title={banning ? 'Ban user' : 'Unban user'}
      footer={{ kind: 'none' }}
    >
      <form.AppForm>
        <form.Form className="grid gap-5">
          <div className="grid gap-1">
            <p className="m-0">
              {banning
                ? `Ban ${name}? They will no longer be able to use Tadoku.`
                : `Unban ${name}? They will be able to use Tadoku again.`}
            </p>
            <p className="m-0 text-metadata text-muted wrap-anywhere">{user.email}</p>
          </div>
          <form.AppField name="reason" validators={{ onSubmit: ({ value }) => reasonProblem(value) }}>
            {field => <field.TextArea label="Reason" hint="Kept in the audit log." required rows={4} disabled={pending} />}
          </form.AppField>
          {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
          <div className="flex flex-wrap justify-end gap-inline">
            <Button variant="ghost" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant={banning ? 'destructive' : 'default'} disabled={pending}>
              {pending ? (banning ? 'Banning…' : 'Unbanning…') : banning ? 'Ban user' : 'Unban user'}
            </Button>
          </div>
        </form.Form>
      </form.AppForm>
    </Modal>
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

/** Scrolls a refusal into view once it appears: the dialog can be taller than the screen, with the message at its foot. */
const reveal = (node: HTMLDivElement | null) => node?.scrollIntoView({ block: 'nearest' })

const sameAddress = (typed: string, stored: string) => typed.trim().toLowerCase() === stored.trim().toLowerCase()

/** Files the account's deletion once the administrator retypes its email address and gives a reason. */
export function DeleteAccountDialog({ user, onClose }: { user: AdminUser; onClose: () => void }) {
  const fileDeletion = useFileDeletion()
  const [outcome, setOutcome] = useState<DeletionOutcome | null>(null)
  const form = usePaperForm({
    defaultValues: { email: '', reason: '' },
    onSubmit: async ({ value }) => setOutcome(await fileDeletion({ userId: user.id, email: value.email, reason: value.reason.trim() })),
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const ready = useStore(form.store, state => sameAddress(state.values.email, user.email) && !reasonProblem(state.values.reason))

  if (outcome?.kind === 'filed') {
    return (
      <Modal open onOpenChange={next => { if (!next) onClose() }} title="Delete account" footer={{ kind: 'none' }}>
        <div className="grid gap-5">
          <Flash variant="success" role="status">Deletion filed. The account is locked.</Flash>
          <div className="flex justify-end"><Button onClick={onClose}>Close</Button></div>
        </div>
      </Modal>
    )
  }

  return (
    <Modal open onOpenChange={next => { if (!next && !pending) onClose() }} title="Delete account" footer={{ kind: 'none' }}>
      <form.AppForm>
        <form.Form className="grid gap-5 [&_p]:m-0">
          <div className="grid gap-1">
            <p>
              Delete the account of <strong>{user.displayName || 'this user'}</strong>? This cannot be undone. The
              account is locked at once and its data is deleted in the background.
            </p>
            <p className="text-metadata text-muted wrap-anywhere">{user.email}</p>
          </div>
          <ul className="m-0 grid gap-2 ps-5">
            <li>Deleted: sign-in, sessions, the email address, logs outside finished contests and registrations in unfinished contests.</li>
            <li>
              Kept: logs in finished contests, anonymised as “Deleted participant” without descriptions or tags, and
              contests the user owns, shown under “Deleted organizer”.
            </li>
          </ul>
          <form.AppField
            name="email"
            listeners={{ onChange: () => setOutcome(null) }}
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
            listeners={{ onChange: () => setOutcome(null) }}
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
            <Button variant="ghost" disabled={pending} onClick={onClose}>Cancel</Button>
            <Button type="submit" variant="destructive" disabled={!ready || pending}>
              {pending ? 'Filing deletion…' : 'Delete account'}
            </Button>
          </div>
        </form.Form>
      </form.AppForm>
    </Modal>
  )
}
