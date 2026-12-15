import { Button, cn } from 'paper-ui'
import { PlusIcon, TrashIcon, iconClassName } from 'paper-ui/icons'
import { useRef, useState } from 'react'
import { isLoopback, maxRedirectUris, redirectUriProblem } from '../lib/redirect-uris'
import { useIdentity } from '../lib/session'

/** The redirect URL field's own check, standing in for the rows' messages; never shown. */
export const rowsRefused = 'rows'

const trimmedRows = (value: string) => value.split(/\r?\n/).map(line => line.trim())

/** Each row's problem, the API's or a repeat of an earlier row. */
function rowProblems(values: readonly string[]) {
  return values.map((value, index) => {
    if (!value) return undefined
    return redirectUriProblem(value) ?? (values.slice(0, index).includes(value) ? 'Already added' : undefined)
  })
}

/** Whether the field holds a URL the API would refuse, or the same URL twice. */
export const redirectUrisRefused = (value: string) => rowProblems(trimmedRows(value)).some(Boolean)

/** The URLs the field sends, without blank rows or repeats. */
export const redirectUriList = (value: string) => [...new Set(trimmedRows(value).filter(Boolean))]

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

const control = [
  'min-h-control w-full min-w-0 rounded-none border bg-field px-field-x py-field-y font-mono text-base leading-125 text-ink',
  'placeholder:text-muted placeholder:opacity-full not-disabled:hover:border-field-edge-hover',
  'focus-visible:relative focus-visible:z-lift focus-visible:outline-halo focus-visible:outline-offset-0',
  'forced-colors:focus-visible:border-b-forced-highlight forced-colors:focus-visible:outline-forced-highlight',
].join(' ')
const valid = cn('border-field-edge focus-visible:border-focus focus-visible:outline-focus-halo')
const invalid = cn('border-danger border-b-danger focus-visible:border-danger focus-visible:outline-danger-halo')

type Row = { readonly key: number; readonly value: string }

/**
 * Redirect URLs as rows to add and remove, up to the API's limit, each checked as the API would once it's left or the
 * form is sent. A refusal from the API names a line, which is its row. An app without a secret also lists the built-in
 * callbacks; a server app without a URL says no one can sign in.
 */
export function RedirectUris({ formId, value, onChange, server, refusal, submitted }: {
  readonly formId: string
  readonly value: string
  readonly onChange: (value: string) => void
  readonly server: boolean
  /** The API's refusal of the field, which names its line. */
  readonly refusal?: string
  readonly submitted: boolean
}) {
  const [rows, setRows] = useState<readonly Row[]>(() => (value ? value.split(/\r?\n/) : []).map((line, key) => ({ key, value: line })))
  const [left, setLeft] = useState<ReadonlySet<number>>(() => new Set())
  const focus = useRef<number | undefined>(undefined)
  const add = useRef<HTMLButtonElement>(null)

  const change = (updated: readonly Row[]) => {
    setRows(updated)
    onChange(updated.map(row => row.value).join('\n'))
  }
  const values = rows.map(row => row.value.trim())
  const problems = rowProblems(values)
  const refusedLine = Number(/line (\d+)/.exec(refusal ?? '')?.[1])
  const matched = refusedLine >= 1 && refusedLine <= rows.length
  // The row a submit focuses: the one the API refused, else the first the editor refuses.
  const firstRefused = matched ? refusedLine - 1 : problems.findIndex(Boolean)
  const listed = values.filter(Boolean).length

  return (
    <fieldset className="m-0 grid min-w-0 gap-3 border-0 p-0">
      <legend className="mb-3 flex w-full items-baseline justify-between gap-3 p-0 font-semibold">
        <span>Redirect URLs</span>
        <span className="text-metadata font-regular text-muted">{listed} of {maxRedirectUris}</span>
      </legend>
      <div className="grid gap-2">
        {server ? null : <p className="m-0 text-metadata font-semibold text-muted">Custom</p>}
        {rows.length ? rows.map((row, index) => {
          const n = index + 1
          const message = (refusedLine === n && refusal ? `${refusal.replace(/ on line \d+/, '')} Nothing changed.` : undefined)
            ?? (submitted || left.has(row.key) ? problems[index] : undefined)
          const covered = !message && !server && isLoopback(values[index]) && (submitted || left.has(row.key))
          const messageId = `${formId}-redirect-${row.key}-message`
          return (
            <div key={row.key} className="grid grid-cols-content-end items-start gap-x-1.5 gap-y-1">
              <input
                ref={element => {
                  if (element && focus.current === row.key) {
                    focus.current = undefined
                    element.focus()
                  }
                }}
                id={index === firstRefused ? `${formId}-redirect_uris` : `${formId}-redirect-${row.key}`}
                type="url"
                aria-label={`Redirect URL ${n}`}
                aria-invalid={Boolean(message)}
                aria-describedby={message || covered ? messageId : undefined}
                className={`${control} ${message ? invalid : valid}`}
                value={row.value}
                placeholder="https://example.com/callback"
                spellCheck={false}
                autoCapitalize="none"
                autoComplete="off"
                onChange={event => {
                  // A row's message waits until it is left again, so it doesn't change with each keystroke.
                  setLeft(current => { const rest = new Set(current); rest.delete(row.key); return rest })
                  change(rows.map(each => each.key === row.key ? { ...each, value: event.currentTarget.value } : each))
                }}
                onBlur={event => {
                  const leave = () => setLeft(current => new Set(current).add(row.key))
                  const next = event.relatedTarget
                  if (!((next instanceof HTMLButtonElement || next instanceof HTMLAnchorElement) && next.matches(':active'))) return leave()
                  // A button pressed with the pointer: shown at once, the message would move the button from under the
                  // pointer before its click lands, so it waits until the press ends and the click is handled.
                  const pressed = new AbortController()
                  // oxlint-disable-next-line paper/no-effect -- Show a row's message only after the pressed button's click.
                  const release = () => { pressed.abort(); setTimeout(leave) }
                  window.addEventListener('pointerup', release, { signal: pressed.signal })
                  window.addEventListener('pointercancel', release, { signal: pressed.signal })
                }}
              />
              <Button
                variant="ghost"
                aria-label={`Remove redirect URL ${n}`}
                onClick={() => {
                  const remaining = rows.filter(each => each.key !== row.key)
                  focus.current = remaining[Math.max(0, index - 1)]?.key
                  change(remaining)
                  if (focus.current === undefined) add.current?.focus()
                }}
              >
                <TrashIcon className={iconClassName()} aria-hidden="true" />
              </Button>
              {message || covered ? (
                <p id={messageId} role={message ? 'alert' : undefined} className={`col-span-full m-0 text-metadata ${message ? 'font-semibold text-danger' : 'text-muted'}`}>
                  {message ?? 'Covered by the built-in loopback callback'}
                </p>
              ) : null}
            </div>
          )
        }) : (
          <p className={`m-0 border border-dashed px-3 py-2.5 text-metadata ${server ? 'border-warning font-semibold text-warning' : 'border-rule text-muted'}`}>
            {server ? 'Add a redirect URL so users can sign in' : 'No custom URLs'}
          </p>
        )}
        <div>
          <Button
            ref={add}
            variant="outline"
            leadingIcon={<PlusIcon className={iconClassName('compact')} aria-hidden="true" />}
            disabled={rows.length >= maxRedirectUris}
            onClick={() => {
              const row = { key: Math.max(-1, ...rows.map(each => each.key)) + 1, value: '' }
              focus.current = row.key
              change([...rows, row])
            }}
          >
            Add URL
          </Button>
        </div>
      </div>
      {refusal && !matched ? <p role="alert" className="m-0 text-metadata font-semibold text-danger">{refusal} Nothing changed.</p> : null}
      {server ? null : <BuiltInCallbacks />}
    </fieldset>
  )
}
