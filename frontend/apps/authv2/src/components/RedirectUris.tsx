import { Button } from 'paper-ui'
import { PlusIcon, TrashIcon, iconClassName } from 'paper-ui/icons'
import { useRef, type FocusEvent } from 'react'
import { isLoopback, maxRedirectUris, redirectUriProblem } from '../lib/redirect-uris'
import { useIdentity } from '../lib/session'
import type { AppFormApi } from './AppForm'

/** Each row's problem: one the API would refuse, or a repeat of an earlier row. */
function rowProblem(rows: readonly string[], index: number) {
  const values = rows.map(row => row.trim())
  const value = values[index]
  if (!value) return undefined
  return redirectUriProblem(value) ?? (values.slice(0, index).includes(value) ? 'Already added' : undefined)
}

/** A text field's lines as rows; an empty field has none. */
export const redirectRows = (text: string) => text ? text.split(/\r?\n/) : []

/** The URLs the rows send, without blank rows or repeats. */
export const redirectUriList = (rows: readonly string[]) => [...new Set(rows.map(row => row.trim()).filter(Boolean))]

/** The callbacks an app without a secret may use without listing them. */
export function BuiltInCallbacks() {
  const { origin } = useIdentity()
  const callbacks = [
    [<>http://127.0.0.1:<i>port</i>/<i>path</i></>, 'Loopback, any port and path'],
    [<>http://[::1]:<i>port</i>/<i>path</i></>, 'Loopback, any port and path'],
    [<>{origin}/oauth/code</>, 'Tadoku shows a code to paste'],
  ] as const
  return (
    <div className="grid gap-1.5">
      <p id="built-in-callbacks" className="m-0 text-metadata font-semibold text-muted">Built-in</p>
      <ul aria-labelledby="built-in-callbacks" className="m-0 list-none divide-y divide-dashed divide-rule-subtle border border-dashed border-rule p-0">
        {callbacks.map(([url, use], index) => (
          <li key={index} className="flex flex-wrap justify-between gap-x-3 gap-y-0.5 px-3 py-2">
            <code className="font-mono text-metadata wrap-anywhere">{url}</code>
            <span className="text-metadata text-muted">{use}</span>
          </li>
        ))}
      </ul>
    </div>
  )
}

/**
 * Marks a row left when its input loses focus. Left by pressing a button or link with the pointer, its message would
 * show at once and move what's below it from under the pointer before the click lands, so it waits until the press
 * ends; a press that removed a row leaves the rest as they were.
 */
function leaveRow(leave: () => void, rowCount: () => number) {
  return (event: FocusEvent<HTMLDivElement>) => {
    if (!(event.target instanceof HTMLInputElement)) return
    event.stopPropagation()
    const next = event.relatedTarget
    if (!((next instanceof HTMLButtonElement || next instanceof HTMLAnchorElement) && next.matches(':active'))) return leave()
    const count = rowCount()
    const pressed = new AbortController()
    const release = () => {
      pressed.abort()
      // oxlint-disable-next-line paper/no-effect -- Show a row's message only after the pressed button's click.
      setTimeout(() => { if (rowCount() >= count) leave() })
    }
    window.addEventListener('pointerup', release, { signal: pressed.signal })
    window.addEventListener('pointercancel', release, { signal: pressed.signal })
  }
}

/**
 * Redirect URLs as rows to add and remove, up to the API's limit, each checked as the API would once it's left or the
 * form is sent. An app without a secret also lists the built-in callbacks; a server app without a URL says no one can
 * sign in.
 */
export function RedirectUris({ form, formId, server, submitted }: {
  readonly form: AppFormApi
  readonly formId: string
  readonly server: boolean
  readonly submitted: boolean
}) {
  const focus = useRef<number | undefined>(undefined)
  const add = useRef<HTMLButtonElement>(null)
  const rowId = (index: number) => `${formId}-redirect-${index}`
  return (
    <form.AppField name="redirect_rows" mode="array">
      {rows => {
        const values = rows.state.value
        return (
          <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
            <legend className="mb-3 flex w-full items-baseline justify-between gap-3 p-0 font-semibold">
              <span>Redirect URLs</span>
              <span className="text-metadata font-regular text-muted">{redirectUriList(values).length} of {maxRedirectUris}</span>
            </legend>
            <div className="grid gap-2">
              {server ? null : <p className="m-0 text-metadata font-semibold text-muted">Custom</p>}
              {values.length ? values.map((_, index) => (
                <form.AppField
                  key={index}
                  name={`redirect_rows[${index}]`}
                  validators={{
                    // A row is checked once it's left, until it's typed in again, or once the form was sent. Any
                    // row's change rechecks the others, for repeats.
                    onChange: ({ fieldApi }) => fieldApi.state.meta.isBlurred || fieldApi.form.state.submissionAttempts
                      ? rowProblem(fieldApi.form.getFieldValue('redirect_rows'), index)
                      : undefined,
                    onChangeListenTo: values.flatMap((_, other) => other === index ? [] : [`redirect_rows[${other}]` as const]),
                    // Checks nothing; Paper shows a touched field's message only when it has a blur check.
                    onBlur: () => undefined,
                  }}
                  listeners={{ onChange: ({ fieldApi }) => fieldApi.setMeta(meta => ({ ...meta, isBlurred: false })) }}
                >
                  {field => {
                    const left = submitted || field.state.meta.isBlurred
                    const covered = left && !server && !field.state.meta.errors.length && isLoopback(field.state.value.trim())
                    const leave = () => {
                      field.handleBlur()
                      field.validate('change')
                    }
                    return (
                      <div onBlurCapture={leaveRow(leave, () => form.getFieldValue('redirect_rows').length)}>
                        <field.Input
                          ref={element => {
                            if (element && focus.current === index) {
                              focus.current = undefined
                              element.focus()
                            }
                          }}
                          id={rowId(index)}
                          type="url"
                          label={`Redirect URL ${index + 1}`}
                          labelVisibility="screen-reader"
                          hint={covered ? 'Covered by the built-in loopback callback' : undefined}
                          placeholder="https://example.com/callback"
                          spellCheck={false}
                          autoCapitalize="none"
                          autoComplete="off"
                          action={{
                            label: `Remove redirect URL ${index + 1}`,
                            icon: <TrashIcon className={iconClassName()} aria-hidden="true" />,
                            onClick: () => {
                              // The row before takes focus, else the one that moves up, else Add URL.
                              const next = index ? index - 1 : values.length > 1 ? 0 : undefined
                              if (next === undefined) add.current?.focus()
                              else document.getElementById(rowId(next))?.focus()
                              void rows.removeValue(index)
                            },
                          }}
                        />
                      </div>
                    )
                  }}
                </form.AppField>
              )) : (
                <p className={`m-0 border border-dashed px-3 py-2.5 text-metadata ${server ? 'border-warning font-semibold text-warning' : 'border-rule text-muted'}`}>
                  {server ? 'Add a redirect URL so users can sign in' : 'No custom URLs'}
                </p>
              )}
              <div>
                <Button
                  ref={add}
                  variant="outline"
                  leadingIcon={<PlusIcon className={iconClassName('compact')} aria-hidden="true" />}
                  disabled={values.length >= maxRedirectUris}
                  onClick={() => {
                    focus.current = values.length
                    rows.pushValue('')
                  }}
                >
                  Add URL
                </Button>
              </div>
            </div>
            {server ? null : <BuiltInCallbacks />}
          </fieldset>
        )
      }}
    </form.AppField>
  )
}
