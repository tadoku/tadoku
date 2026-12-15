import { usePaperForm, useStore } from 'paper-ui'
import { useRef, useState, type FormEvent } from 'react'
import { problemFor, sendIdentity, type Code, type Operation, type Problem } from './identity'
import { useIdentity } from './session'

type Values = Record<string, string>
/** Text fields hold strings; checkboxes hold whether they are checked; a list of rows holds each row's text. */
type FormValues = Record<string, string | boolean | string[]>

/** A control's value in the form data: a checkbox is checked when the data has its name. */
function valueIn(data: FormData, name: string, fallback: FormValues[string]) {
  if (typeof fallback === 'boolean') return data.has(name)
  if (Array.isArray(fallback)) return fallback
  const value = data.get(name)
  return typeof value === 'string' ? value : fallback
}

/** Values typed into the server-rendered controls before hydration, which the form adopts as its own. */
function typedValues<V extends FormValues>(id: string, defaults: V): V {
  if (typeof document === 'undefined') return defaults
  const element = document.getElementById(id)
  if (!(element instanceof HTMLFormElement)) return defaults
  const data = new FormData(element)
  return Object.fromEntries(Object.entries(defaults).map(([name, fallback]) => [name, valueIn(data, name, fallback)])) as V
}

/** Navigation never settles, so the submit button stays pending until the next page replaces this one. */
export function navigate(url: string) {
  window.location.assign(url)
  return new Promise<never>(() => {})
}

/**
 * A progressively enhanced account form. Without JavaScript it posts to the `/actions` route; once hydrated it adopts
 * any values already typed and sends JSON from the browser to the identity API, mapping rejections onto the field
 * they concern or onto the form.
 */
export function useAccountForm<V extends FormValues>({
  operation, id, defaultValues, adopt, nativeError, messageValues, reauthenticate, body, placeProblem, onSuccess,
}: {
  readonly operation: Operation
  readonly id: string
  readonly defaultValues: V
  /** Derives values from the adopted ones, such as a list's rows from the text typed before hydration. */
  readonly adopt?: (values: V) => V
  /** An error code returned to this page by a native submission. */
  readonly nativeError?: Code
  /** Values that problem messages name but the form doesn't hold, such as the app's name or a native error's line. */
  readonly messageValues?: Values
  /** Where to go, instead of showing the problem, when only a fresh login resolves it. */
  readonly reauthenticate?: string
  /** The values to send; required when the form has checkboxes. */
  readonly body?: (values: V) => Values
  /** Where the API's problem shows instead of on the field it names, or on the form; undefined keeps that default. */
  readonly placeProblem?: (problem: Problem, values: V) => { form?: Problem; fields: Record<string, string> } | undefined
  /** Receives the API's answer, already checked by the generated client. */
  readonly onSuccess: (values: V, data: unknown) => unknown
}) {
  const { api } = useIdentity()
  const [initialValues] = useState(() => {
    const typed = typedValues(id, defaultValues)
    return adopt ? adopt(typed) : typed
  })
  const answer = useRef<unknown>(undefined)
  const names = Object.keys(defaultValues)
  const form = usePaperForm({
    defaultValues: initialValues,
    validators: {
      onSubmitAsync: async ({ value }) => {
        // Sent from the browser, so login throttling sees the visitor's own address.
        const browser = { baseUrl: api, credentials: 'include' as const, headers: { Accept: 'application/json' } }
        const values = body ? body(value) : value as Values
        const result = await sendIdentity(operation, browser, values)
        if (result.ok) {
          answer.current = result.data
          return
        }
        const problem = problemFor(result.code, operation, { ...values, ...messageValues, line: String(result.line ?? '') })
        if (problem.reauthenticate && reauthenticate) return navigate(reauthenticate)
        const placed = placeProblem?.(problem, value)
        if (placed) return placed
        return problem.field ? { fields: { [problem.field]: problem.message } } : { form: problem, fields: {} }
      },
    },
    onSubmit: ({ value }) => onSuccess(value, answer.current),
    onSubmitInvalid: ({ formApi }) => {
      const problem = formApi.state.errorMap.onSubmit as Problem | undefined
      if (problem?.code === 'wrong_password') formApi.resetField('password' as never)
      const name = problem?.code === 'wrong_password' ? 'password'
        : names.find(field => formApi.getFieldMeta(field as never)?.errors.length)
      if (name) document.getElementById(`${id}-${name}`)?.focus()
    },
  })
  const pending = useStore(form.store, state => state.isSubmitting)
  const submitted = useStore(form.store, state => state.submissionAttempts > 0)
  const succeeded = useStore(form.store, state => state.isSubmitSuccessful)
  const formError = useStore(form.store, state => state.errorMap.onSubmit) as Problem | undefined
  const problem = formError ?? (!submitted && nativeError ? problemFor(nativeError, operation, messageValues) : undefined)

  const adoptTypedValues = (event: FormEvent<HTMLFormElement>) => {
    const data = new FormData(event.currentTarget)
    for (const name of names) {
      const current = form.getFieldValue(name as never) as unknown as FormValues[string]
      const value = valueIn(data, name, current)
      if (value !== current) form.setFieldValue(name as never, value as never)
    }
  }

  return {
    form,
    pending,
    submitted,
    succeeded,
    problem,
    fieldId: (name: keyof V & string) => `${id}-${name}`,
    formProps: { id, method: 'post', action: `/actions/${operation}`, onSubmitCapture: adoptTypedValues },
  }
}
