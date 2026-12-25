import { Button, Modal, buttonClassName } from 'paper-ui'
import { useId, useRef, useState, useSyncExternalStore, type MouseEvent, type ReactNode } from 'react'
import { useAccountForm } from '../lib/account-form'
import type { Code, Operation } from '../lib/identity'
import { useLoginAgain } from '../lib/oauth'
import { CardPage } from '../patterns/CardPage'
import { FormProblem } from './AccountForm'

const subscribeNever = () => () => {}

/** Whether React has hydrated the page: false while the server renders it and until hydration, then true. */
export const useHydrated = () => useSyncExternalStore(subscribeNever, () => true, () => false)

/**
 * Which confirmation is open. A page opens one from its URL, as a native link or a refusal lands on it; once hydrated,
 * a link opens one in place, so the page stays and the URL doesn't change.
 */
export function useConfirmation<T extends string>(fromUrl: T | undefined, closeUrl: () => unknown) {
  const [open, setOpen] = useState<{ readonly target?: T; readonly fromUrl: boolean }>({ target: fromUrl, fromUrl: Boolean(fromUrl) })
  return {
    target: open.target,
    /** The trigger's click handler: a plain click opens the confirmation here; a modified one keeps the link's own. */
    opener: (target: T) => (event: MouseEvent<HTMLAnchorElement>) => {
      if (event.button !== 0 || event.metaKey || event.ctrlKey || event.shiftKey || event.altKey) return
      event.preventDefault()
      // Safari doesn't focus a clicked link; the dialog returns focus to whatever had it.
      event.currentTarget.focus()
      setOpen({ target, fromUrl: false })
    },
    /** Closes it; one the URL opened also leaves the URL, so a reload doesn't open it again. */
    close: () => {
      setOpen({ fromUrl: false })
      if (open.fromUrl) void closeUrl()
    },
    /** Closes it without touching the URL, for a write whose page must not reload. */
    dismiss: () => setOpen({ fromUrl: false }),
  }
}

/** The write a confirmation sends: the given values to the operation, and nothing else. */
export function useConfirmWrite({ operation, values, messageValues, nativeError, onSuccess }: {
  readonly operation: Operation
  readonly values: Record<string, string>
  readonly messageValues?: Record<string, string>
  readonly nativeError?: Code
  readonly onSuccess: (data: unknown) => unknown
}) {
  const write = useAccountForm({
    operation,
    id: operation,
    defaultValues: values,
    nativeError,
    messageValues,
    reauthenticate: useLoginAgain(),
    onSuccess: (_, data) => onSuccess(data),
  })
  return { ...write, values }
}

export type ConfirmedWrite = ReturnType<typeof useConfirmWrite>

/**
 * A confirmation of the given write. Once hydrated it opens as a modal over the page, with focus on Cancel; until
 * then, and without JavaScript, it is its own page with a Cancel link.
 */
export function ConfirmWrite({ write, title, confirm, pendingLabel, destructive, cancelHref, onCancel, children }: {
  readonly write: ConfirmedWrite
  readonly title: string
  readonly confirm: string
  readonly pendingLabel: string
  readonly destructive?: boolean
  readonly cancelHref: string
  readonly onCancel: () => void
  readonly children: ReactNode
}) {
  const hydrated = useHydrated()
  const cancel = useRef<HTMLButtonElement>(null)
  const consequence = useId()
  const { form, formProps, pending, problem, values } = write
  const submit = (
    <Button type="submit" form={formProps.id} variant={destructive ? 'destructive' : 'default'} loading={pending} loadingLabel={pendingLabel}>
      {confirm}
    </Button>
  )
  const body = (
    <>
      <div id={consequence} className="grid gap-4 *:m-0 *:leading-170">{children}</div>
      <form.AppForm>
        <form.Form {...formProps}>
          {problem ? <div className="mt-5"><FormProblem problem={problem} /></div> : null}
          {Object.entries(values).map(([name, value]) => <input key={name} type="hidden" name={name} value={value} />)}
        </form.Form>
      </form.AppForm>
    </>
  )

  if (!hydrated) {
    return (
      <CardPage title={title}>
        {body}
        <div className="mt-7 flex flex-wrap items-center gap-x-5 gap-y-3 *:shrink-0">
          <a href={cancelHref} className={buttonClassName({ variant: 'ghost' })}>Cancel</a>
          {submit}
        </div>
      </CardPage>
    )
  }
  return (
    <Modal
      open
      onOpenChange={open => { if (!open && !pending) onCancel() }}
      title={title}
      initialFocus={cancel}
      footer={{
        kind: 'custom',
        content: (
          <>
            <Button ref={cancel} variant="outline" aria-describedby={consequence} onClick={onCancel} disabled={pending}>Cancel</Button>
            {submit}
          </>
        ),
      }}
    >
      {body}
    </Modal>
  )
}
