import { Button, Flash, Modal, usePaperForm, useStore } from 'paper-ui'
import { TrashIcon, iconClassName } from 'paper-ui/icons'
import { useId, useState } from 'react'
import {
  displayNameProblem,
  reasonLimit,
  useChangeRole,
  useFileDeletion,
  useRenameUser,
  type ActiveAccount,
  type AdminUser,
  type DeletionOutcome,
  type DeletionRefusal,
  type RenameResult,
  type RoleChangeResult,
} from '../lib/admin-users'
import { failureMessage } from '../lib/result'
import { adminRefused } from './admin-refused'
import { InspectorAction, InspectorRow, inspectorFootAction } from './AdminListDetail'

const reasonProblem = (reason: string) => {
  const length = Array.from(reason.trim()).length
  if (length === 0) return 'Enter a reason.'
  if (length > reasonLimit) return 'The reason can be at most 1,000 characters.'
  return undefined
}

const optionalReasonProblem = (reason: string) =>
  Array.from(reason.trim()).length > reasonLimit ? 'The reason can be at most 1,000 characters.' : undefined

const renameFailures: Record<Extract<RenameResult, { ok: false }>['reason'], string> = {
  'invalid-name': 'Tadoku refused that name, so nothing changed. Use 2 to 32 characters, including a visible one.',
  rejected: 'The request was refused, so nothing changed. Check that the reason has at most 1,000 characters.',
  'deletion-filed': 'This account’s deletion is filed, so its name can’t change. Nothing changed.',
  forbidden: adminRefused,
  'not-found': 'This account no longer exists. Nothing changed.',
  unavailable: 'The API didn’t confirm the rename, so it may or may not be saved. Reload to check the name before trying again.',
}

/**
 * The account's display name, with the rename that replaces it, such as when it is inappropriate. A locked account,
 * whose deletion is filed, offers none: the inspector's foot says why.
 */
export function DisplayNameRow({ user }: { user: ActiveAccount }) {
  return (
    <InspectorRow label="Display name" actions={user.deletionFiled ? null : <RenameDialog user={user} />}>
      <p className="m-0 font-semibold wrap-anywhere">{user.displayName || 'No name'}</p>
    </InspectorRow>
  )
}

/** Renames the account in a dialog that asks for the new name and an optional reason for the audit log. */
function RenameDialog({ user }: { user: AdminUser }) {
  const renameUser = useRenameUser()
  const formId = useId()
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const form = usePaperForm({
    defaultValues: { displayName: user.displayName, reason: '' },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const result = await renameUser({ userId: user.id, displayName: value.displayName.trim(), reason: value.reason.trim() })
      if (result.ok) setOpen(false)
      else setFailure(failureMessage(renameFailures, result.reason))
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const changeOpen = (next: boolean) => {
    if (pending) return
    if (next) {
      form.reset({ displayName: user.displayName, reason: '' }, { keepDefaultValues: true })
      setFailure(null)
    }
    setOpen(next)
  }

  return (
    <Modal
      trigger={<InspectorAction>Rename…</InspectorAction>}
      open={open}
      onOpenChange={changeOpen}
      title={`Rename ${user.displayName || 'this user'}?`}
      description="The new name shows everywhere their name does, such as leaderboards and their profile."
      footer={{
        kind: 'custom',
        content: <>
          <Button variant="outline" disabled={pending} onClick={() => changeOpen(false)}>Cancel</Button>
          <Button type="submit" form={formId} disabled={pending}>{pending ? 'Renaming…' : 'Rename'}</Button>
        </>,
      }}
    >
      <form.AppForm>
        <form.Form id={formId} className="grid gap-4">
          <form.AppField name="displayName" validators={{ onSubmit: ({ value }) => displayNameProblem(value) }}>
            {field => <field.Input label="New display name" autoComplete="off" required disabled={pending} />}
          </form.AppField>
          <form.AppField name="reason" validators={{ onSubmit: ({ value }) => optionalReasonProblem(value) }}>
            {field => <field.TextArea label="Reason" hint="Optional. The audit log keeps it even after the account is deleted, so don’t repeat the name here." rows={3} disabled={pending} />}
          </form.AppField>
          {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
        </form.Form>
      </form.AppForm>
    </Modal>
  )
}

/**
 * An ID under `label`, with an action that copies it; its "Copied" lasts until the action loses focus, a failure until
 * the next try.
 */
export function IdRow({ id, label = 'ID' }: { id: string; label?: string }) {
  const [copy, setCopy] = useState<'idle' | 'copied' | 'failed'>('idle')
  // Without a clipboard (an insecure page) writeText isn't there to call, so the call itself sits in the promise.
  const copyId = () => Promise.resolve().then(() => navigator.clipboard.writeText(id)).then(() => setCopy('copied'), () => setCopy('failed'))

  return (
    <InspectorRow
      label={label}
      actions={<InspectorAction onClick={() => void copyId()} onBlur={() => setCopy(state => state === 'copied' ? 'idle' : state)}>{copy === 'copied' ? 'Copied' : 'Copy'}</InspectorAction>}
    >
      <code className="text-sm wrap-anywhere">{id}</code>
      <p role="status" className={copy === 'failed' ? 'm-0 text-sm text-danger' : 'sr-only'}>
        {copy === 'copied' ? `${label} copied` : copy === 'failed' ? `Couldn’t copy. Select the ${label} to copy it.` : ''}
      </p>
    </InspectorRow>
  )
}

const roleFailures: Record<Extract<RoleChangeResult, { ok: false }>['reason'], string> = {
  'deletion-filed': 'This account’s deletion is filed, so its access can’t change. Nothing changed.',
  forbidden: adminRefused,
  'not-found': 'This account no longer exists.',
  unavailable: 'Couldn’t confirm the access change. Reload to check before trying again.',
}

const accessLabels = { admin: 'Administrator', banned: 'Banned', user: 'Active' } as const

/**
 * The account's access, with the ban or unban that changes it. Administrators are never banned here, and a locked
 * account, whose deletion is filed, offers neither.
 */
export function AccessRow({ user }: { user: ActiveAccount }) {
  const banned = user.role === 'banned'

  return (
    <InspectorRow label="Access" actions={user.role === 'admin' || user.deletionFiled ? null : <RoleChangeDialog user={user} />}>
      <p className="m-0 flex items-center gap-2 font-semibold">
        <span
          aria-hidden="true"
          className={`size-2 shrink-0 rounded-full ${banned ? 'bg-danger' : user.role === 'admin' ? 'bg-information' : 'bg-success'}`}
        />
        {accessLabels[user.role]}
      </p>
    </InspectorRow>
  )
}

/** Bans the account, or lifts its ban, in a dialog that asks for a reason for the audit log. */
function RoleChangeDialog({ user }: { user: AdminUser }) {
  const changeRole = useChangeRole()
  const formId = useId()
  const consequence = useId()
  const [open, setOpen] = useState(false)
  const [failure, setFailure] = useState<string | null>(null)
  const banning = user.role !== 'banned'
  const name = user.displayName || 'this user'
  const form = usePaperForm({
    defaultValues: { reason: '' },
    onSubmit: async ({ value }) => {
      setFailure(null)
      const result = await changeRole({ userId: user.id, to: banning ? 'banned' : 'user', reason: value.reason.trim() })
      if (result.ok) setOpen(false)
      else setFailure(failureMessage(roleFailures, result.reason))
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
      trigger={<InspectorAction>{banning ? 'Ban…' : 'Unban…'}</InspectorAction>}
      open={open}
      onOpenChange={changeOpen}
      title={banning ? `Ban ${name}?` : `Unban ${name}?`}
      footer={{
        kind: 'custom',
        content: <>
          <Button variant="outline" aria-describedby={consequence} disabled={pending} onClick={() => changeOpen(false)}>Cancel</Button>
          <Button type="submit" form={formId} variant={banning ? 'destructive' : 'default'} disabled={pending}>
            {pending ? (banning ? 'Banning…' : 'Unbanning…') : banning ? 'Ban user' : 'Unban user'}
          </Button>
        </>,
      }}
    >
      <form.AppForm>
        <form.Form id={formId} className="grid gap-4">
          <p id={consequence} className="m-0">
            {banning ? 'They are signed out and can’t use Tadoku until the ban is lifted.' : 'They can sign in and use Tadoku again.'}
          </p>
          <form.AppField name="reason" validators={{ onSubmit: ({ value }) => reasonProblem(value) }}>
            {field => <field.TextArea label="Reason" hint="Kept in the audit log." aria-describedby={consequence} required rows={4} disabled={pending} />}
          </form.AppField>
          {failure ? <Flash variant="danger" role="alert">{failure}</Flash> : null}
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
  unavailable: 'Couldn’t confirm the deletion was filed. Trying again is safe.',
}

const sameAddress = (typed: string, stored: string) => typed.trim().toLowerCase() === stored.trim().toLowerCase()

/**
 * The inspector foot's account deletion: a dialog that files it once the administrator retypes the account's email
 * address and gives a reason. Administrators' accounts offer none until they lose the role, and a filed deletion
 * shows that the account is locked.
 */
export function DeleteAccountAction({ user }: { user: ActiveAccount }) {
  const fileDeletion = useFileDeletion()
  const formId = useId()
  const consequence = useId()
  const [open, setOpen] = useState(false)
  const [outcome, setOutcome] = useState<DeletionOutcome | null>(null)
  const form = usePaperForm({
    defaultValues: { email: '', reason: '' },
    onSubmit: async ({ value }) => {
      const result = await fileDeletion({ userId: user.id, email: value.email, reason: value.reason.trim() })
      if (!result.ok) return setOutcome(result)
      setOpen(false)
    },
  })
  // An edit clears its field's blur error, which would otherwise vanish on the next press and move the buttons from under it.
  const edited = ({ fieldApi }: { fieldApi: { setErrorMap: (errors: { onBlur: undefined }) => void } }) => {
    setOutcome(null)
    fieldApi.setErrorMap({ onBlur: undefined })
  }
  const pending = useStore(form.store, state => state.isSubmitting)
  const ready = useStore(form.store, state => sameAddress(state.values.email, user.email) && !reasonProblem(state.values.reason))
  const changeOpen = (next: boolean) => {
    if (pending) return
    if (next) {
      form.reset()
      setOutcome(null)
    }
    setOpen(next)
  }

  const locked = user.deletionFiled
  if (!locked && user.role === 'admin') return null
  return (
    <>
      <p role="status" className={locked ? 'm-0 py-2 text-sm text-muted' : 'sr-only'}>
        {locked ? 'Deletion filed. The account is locked.' : ''}
      </p>
      {locked ? null : (
        <Modal
          trigger={(
            <Button variant="destructive-ghost" className={inspectorFootAction} leadingIcon={<TrashIcon className={iconClassName('compact')} />}>
              Delete account…
            </Button>
          )}
          open={open}
          onOpenChange={changeOpen}
          title={`Delete ${user.displayName || 'this user'}’s account?`}
          footer={{
            kind: 'custom',
            content: <>
              <Button variant="outline" aria-describedby={`${consequence} ${consequence}-data`} disabled={pending} onClick={() => changeOpen(false)}>Cancel</Button>
              <Button type="submit" form={formId} variant="destructive" disabled={!ready || pending}>
                {pending ? 'Filing deletion…' : 'Delete account'}
              </Button>
            </>,
          }}
        >
          <form.AppForm>
            <form.Form id={formId} className="grid gap-4 [&_p]:m-0">
              <p id={consequence}>The account is locked at once and its data is deleted in the background. This can’t be undone.</p>
              <ul id={`${consequence}-data`} className="m-0 grid gap-2 ps-5 text-sm">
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
                  // The address has focus on open, so leaving it empty is no mistake yet; Delete account stays disabled.
                  onBlur: ({ value }) => value.trim() === '' || sameAddress(value, user.email) ? undefined : 'This does not match the account’s email address.',
                }}
              >
                {field => (
                  <field.Input
                    label={`Type ${user.email} to confirm`}
                    aria-describedby={`${consequence} ${consequence}-data`}
                    autoComplete="off"
                    autoCapitalize="off"
                    spellCheck={false}
                    disabled={pending}
                  />
                )}
              </form.AppField>
              <form.AppField name="reason" listeners={{ onChange: edited }} validators={{ onBlur: ({ value }) => reasonProblem(value) }}>
                {field => (
                  <field.TextArea
                    label="Reason"
                    hint="Kept in the audit log. Leave out the email address and display name."
                    rows={3}
                    disabled={pending}
                  />
                )}
              </form.AppField>
              {outcome?.ok === false ? <Flash variant="danger" role="alert">{failureMessage(refusalMessages, outcome.reason)}</Flash> : null}
            </form.Form>
          </form.AppForm>
        </Modal>
      )}
    </>
  )
}
