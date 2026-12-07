import { useQuery } from '@tanstack/react-query'
import { Link, useHydrated, useNavigate } from '@tanstack/react-router'
import { Button, cn, formFooter, type Option, type OptionGroup, PageHeader, Surface, usePaperForm, useStore, useToast, withPaperForm } from 'paper-ui'
import { useEffect, useMemo, useRef, useState } from 'react'
import {
  draftFromLog,
  firstDraft,
  isTimed,
  languageEditable,
  logDraftSchema,
  toLogUpdate,
  toNewLog,
  toScorePreview,
  unitFor,
  unitsFor,
  type LogDraft,
} from '../lib/log-draft'
import { logName, numberFormat } from '../lib/format'
import { readLastLogged, rememberLastLogged } from '../lib/log-preferences'
import { useLinks } from '../lib/links'
import {
  scorePreviewQuery,
  tagSuggestionsQuery,
  useSaveLog,
  useUpdateLog,
  type ImmersionLog,
  type LogOptions,
  type SaveLogFailure,
} from '../lib/logs'
import { useLoginUrl } from '../lib/session'
import { TagsSidebar, maxTags } from './TagsSidebar'
/** A new activity, or a change to a saved one, whose activity and contest submissions stay fixed. */
export type LogFormTarget = { kind: 'new'; amount?: number } | { kind: 'edit'; log: ImmersionLog }

const choicesLost = "Your log is saved, but we couldn't remember its language and activity for next time. Your browser might be blocking this site from saving data."

export function LogForm({ options, viewerId, target }: { options: LogOptions; viewerId: string; target: LogFormTarget }) {
  const hydrated = useHydrated()
  const navigate = useNavigate()
  const toast = useToast()
  const saveLog = useSaveLog()
  const updateLog = useUpdateLog()
  const [failure, setFailure] = useState<SaveLogFailure | null>(null)
  // One key for as long as this draft is on screen, made by its first save, so saving it again returns the log that
  // save made. A saved draft leaves the form, and the next form makes its own key.
  const draftKey = useRef<string>(undefined)
  const schema = useMemo(() => logDraftSchema(options), [options])
  const [defaultValues] = useState(() => target.kind === 'edit' ? draftFromLog(options, target.log) : firstDraft(options, target.amount))
  const form = usePaperForm({
    defaultValues,
    validators: { onChange: schema, onSubmit: schema },
    onSubmit: async ({ value }) => {
      setFailure(null)
      if (target.kind === 'edit') {
        const result = await updateLog(toLogUpdate(value, options, viewerId, target.log))
        if (!result.ok) return setFailure(result.reason)
        return navigate({ to: '/logs/$logId', params: { logId: result.data.id }, replace: true })
      }

      const result = await saveLog(toNewLog(value, options, viewerId, draftKey.current ??= crypto.randomUUID()))
      if (!result.ok) return setFailure(result.reason)
      const { id, language, activity } = result.data
      try {
        rememberLastLogged(language.code, activity.id)
      } catch {
        toast.add({ variant: 'warning', description: choicesLost })
      }
      // Contests are chosen in a separate step after saving.
      return options.registrations.length
        ? navigate({ to: '/logs/$logId/contests', params: { logId: id }, search: { preselect: 1 }, replace: true })
        : navigate({ to: '/logs/$logId', params: { logId: id }, replace: true })
    },
  })
  useRestoredChoices(form, options, target)
  const pending = useStore(form.store, state => state.isSubmitting)
  const languageCode = useStore(form.store, state => state.values.languageCode)
  const activityId = useStore(form.store, state => state.values.activityId)

  const units = unitsFor(options, languageCode, activityId).map(unit => ({ value: unit.unit_key, label: unit.name }))
  const disabled = !hydrated || pending
  const editing = target.kind === 'edit' ? target.log : null

  return (
    <div>
      {editing ? (
        <PageHeader
          title="Edit log"
          lead={`${editing.language.name} · ${editing.activity.name}`}
          backLink={{ href: `/logs/${editing.id}`, label: logName(editing) }}
        />
      ) : (
        <PageHeader title="Log activity" />
      )}
      <form.AppForm>
        <div className="grid min-w-0 items-start gap-6 lg:grid-cols-log lg:gap-12">
          <form.Form className="grid min-w-0 max-w-panel gap-4" aria-busy={pending}>
            <Surface className="min-w-0 overflow-hidden p-0 wrap-anywhere">
              <fieldset className="m-0 grid min-w-0 gap-6 border-0 p-0 p-record-inset" disabled={disabled}>
                {/* An edit can't change the activity, nor the language once submitted to a contest; the header states them. */}
                <ChoiceFields form={form} options={options} showLanguage={!editing || languageEditable(editing)} showActivity={!editing} />
                <MeasureField form={form} timed={isTimed(options, activityId)} units={units} />
                <form.AppField name="description">
                  {field => <field.Input label="Description (optional)" placeholder="e.g. One Piece volume 45" />}
                </form.AppField>
                <TagsField form={form} viewerId={viewerId} />
                <div className="empty:hidden lg:hidden">
                  <TagsSidebar form={form} activityId={activityId} disabled={disabled} compact />
                </div>
              </fieldset>
              {failure ? <SaveFailure failure={failure} viewerId={viewerId} editing={editing} /> : null}
              <div className={cn(formFooter().root(), 'mx-record-inset mt-0 pb-record-inset')}>
                <div className={formFooter().actions()}>
                  <Button type="submit" disabled={disabled} loading={pending} loadingLabel="Saving">
                    {editing ? 'Save' : 'Log activity'}
                  </Button>
                  {editing
                    ? <Link className="text-link hover:text-link-hover" to="/logs/$logId" params={{ logId: editing.id }}>Cancel</Link>
                    : <Link className="text-link hover:text-link-hover" to="/">Cancel</Link>}
                </div>
                <ScoreEstimate form={form} options={options} />
              </div>
            </Surface>
          </form.Form>
          <aside className="hidden lg:sticky lg:top-20 lg:block lg:min-w-0 lg:pt-1" aria-label="Suggested tags">
            <TagsSidebar form={form} activityId={activityId} disabled={disabled} compact={false} />
          </aside>
        </div>
      </form.AppForm>
    </div>
  )
}

/**
 * Replaces a new draft's language and activity with the browser's last logged ones once, after hydration, so the
 * server and the first client render agree. Controls stay disabled until then, so no entry is overwritten.
 */
function useRestoredChoices(form: { reset: (values: LogDraft, options: { keepDefaultValues: true }) => void }, options: LogOptions, target: LogFormTarget) {
  const restored = useRef(false)
  // oxlint-disable-next-line paper/no-effect -- Restore browser-stored draft choices once after hydration.
  useEffect(() => {
    if (restored.current || target.kind !== 'new') return
    restored.current = true
    const last = readLastLogged()
    if (last.languageCode !== null || last.activityId !== null) {
      form.reset(firstDraft(options, target.amount, last), { keepDefaultValues: true })
    }
  }, [form, options, target])
}

/** The value once it has stopped changing for `ms`; compares with `Object.is`, so pass primitives. */
function useDebouncedValue<T>(value: T, ms: number) {
  const [settled, setSettled] = useState(value)
  // oxlint-disable-next-line paper/no-effect -- Own the debounce subscription; cleanup cancels stale timers.
  useEffect(() => {
    // oxlint-disable-next-line paper/no-effect -- Owned timer; the enclosing effect cancels it on cleanup.
    const timer = setTimeout(() => setSettled(value), ms)
    return () => clearTimeout(timer)
  }, [value, ms])
  return settled
}

/** Tag chips with the viewer's tags containing the typed text, fetched once typing settles for 300 ms. */
const TagsField = withPaperForm({
  defaultValues: {} as LogDraft,
  props: { viewerId: '' },
  render: function TagsField({ form, viewerId }) {
    const hydrated = useHydrated()
    const [query, setQuery] = useState('')
    const settled = useDebouncedValue(query.trim(), 300)
    const { data: suggestions = [] } = useQuery({ ...tagSuggestionsQuery(viewerId, settled), enabled: hydrated })
    const counts = new Map(suggestions.map(suggestion => [suggestion.tag, suggestion.count]))

    return (
      <form.AppField name="tags">
        {field => (
          <field.TagsInput
            label={`Tags (optional, up to ${maxTags})`}
            placeholder="Add tags..."
            maxSelections={maxTags}
            options={suggestions.map(suggestion => suggestion.tag)}
            onQueryChange={setQuery}
            formatOption={tag => (counts.get(tag) ?? 0) > 0 ? `${tag} (${counts.get(tag)}×)` : tag}
          />
        )}
      </form.AppField>
    )
  },
})

/** An amount in one of the activity's units, unless the activity is timed, and the time spent, which timed ones require. */
const MeasureField = withPaperForm({
  defaultValues: {} as LogDraft,
  props: { timed: false, units: [] as Option[] },
  render: function MeasureField({ form, timed, units }) {
    const timeSpent = (
      <form.AppField name="minutes">
        {field => (
          <field.Input label={timed ? 'Time spent (minutes)' : 'Time spent (minutes, optional)'} required={timed} type="number" inputMode="decimal" step="any" min={0} />
        )}
      </form.AppField>
    )
    if (timed) return timeSpent

    // The amount field must be the innermost, because AmountWithUnit binds the field it is rendered in.
    return (
      <>
        <form.AppField name="unitKey">
          {unitField => (
            <form.AppField name="amount">
              {field => (
                <field.AmountWithUnit
                  label="Amount"
                  required
                  unitsLabel="Unit"
                  units={units.length ? units : [{ value: '', label: 'No units available' }]}
                  unitField={unitField}
                  inputMode="decimal"
                  step="any"
                  min={0}
                />
              )}
            </form.AppField>
          )}
        </form.AppField>
        {timeSpent}
      </>
    )
  },
})

/**
 * The log's language and activity, each when it may change. A language change keeps the unit when the new language
 * offers it; otherwise, and after an activity change, the first unit is selected again.
 */
const ChoiceFields = withPaperForm({
  defaultValues: {} as LogDraft,
  props: { options: {} as LogOptions, showLanguage: true, showActivity: true },
  render: function ChoiceFields({ form, options, showLanguage, showActivity }) {
    const selectDependents = (language: string, activity: string) => {
      form.setFieldValue('unitKey', unitFor(options, language, activity))
    }

    return (
      <>
        {showLanguage ? <form.AppField
          name="languageCode"
          listeners={{
            onChange: ({ value }) => {
              const activityId = form.getFieldValue('activityId')
              const unitKey = form.getFieldValue('unitKey')
              if (!unitsFor(options, value, activityId).some(unit => unit.unit_key === unitKey)) selectDependents(value, activityId)
            },
          }}
        >
          {field => <field.Select label="Language" placeholder={field.state.value ? undefined : 'Choose a language'} options={[]} groups={languageGroups(options)} />}
        </form.AppField> : null}
        {showActivity ? <form.AppField
          name="activityId"
          listeners={{
            onChange: ({ value }) => {
              selectDependents(form.getFieldValue('languageCode'), value)
              // Activities count in different units: a quantity for the previous one doesn't carry over.
              form.setFieldValue('amount', Number.NaN)
              form.setFieldValue('minutes', Number.NaN)
            },
          }}
        >
          {field => (
            <field.Select
              label="Activity"
              options={options.configuration.activities.map(activity => ({
                value: String(activity.id),
                label: activity.name,
              }))}
            />
          )}
        </form.AppField> : null}
      </>
    )
  },
})


/**
 * The API's estimate of the draft's score, requested once the draft is valid and has stopped changing for 300 ms. An
 * incomplete draft, a pending first estimate and a failed one show an em dash, and a zero estimate shows N/A.
 */
const ScoreEstimate = withPaperForm({
  defaultValues: {} as LogDraft,
  props: { options: {} as LogOptions },
  render: function ScoreEstimate({ form, options }) {
    const schema = useMemo(() => logDraftSchema(options), [options])
    const draft = useStore(form.store, state => state.values)
    const input = schema.safeParse(draft).success ? JSON.stringify(toScorePreview(draft, options)) : undefined
    const settled = useDebouncedValue(input, 300)
    const { data } = useQuery(scorePreviewQuery(settled === undefined ? undefined : JSON.parse(settled)))

    const score = input !== undefined && data?.ok ? data.data.platform.score : undefined
    return (
      <p className="m-0 tabular-nums max-sm:basis-full" aria-live="polite">
        Estimated score: <strong className="data-pending:font-regular data-pending:text-muted" data-pending={score === undefined ? '' : undefined}>{score === undefined ? '—' : score ? numberFormat.format(score) : 'N/A'}</strong>
      </p>
    )
  },
})

/** The languages the viewer used before, then every language. */
function languageGroups({ configuration }: LogOptions): OptionGroup[] {
  const own = new Set(configuration.user_language_codes ?? [])
  const all = configuration.languages.map(language => ({ value: language.code, label: language.name }))
  const used = all.filter(language => own.has(language.value))

  return [...(used.length ? [{ label: 'Previously used', options: used }] : []), { label: 'All languages', options: all }]
}

const failureMessages: Record<SaveLogFailure, string> = {
  'account-unavailable':
    'Account service unavailable. Nothing was saved. Your entries are kept here; try again when the service recovers.',
  switched:
    'You are now signed in as a different account. Nothing was saved. This draft is kept for the account that started it.',
  invalid: 'The activity was not saved. Check the language, amount, unit and tags, then try again.',
  'signed-out': 'Your session ended. Log in in a new tab, return here and save again. Your entries are kept here.',
  forbidden: 'Your account cannot save activity. Your entries are kept here.',
  deleting: 'Your account is being deleted. Activity cannot be saved.',
  unavailable:
    'We could not confirm whether your activity was saved. Saving again is safe: it will not make a duplicate.',
  'already-saved':
    'This activity was already saved before you changed it. Your changes were not saved. Check your activity to edit it.',
  'not-found': 'The activity could not be saved. Review the language and activity, then try again.',
}

/** Where an edit's outcome differs: retrying an update cannot duplicate it, and its log can disappear. */
const editFailureMessages: Partial<Record<SaveLogFailure, string>> = {
  invalid: 'Your changes were not saved. Check the amount and unit, then try again.',
  forbidden: 'Your account cannot change this activity. Your entries are kept here.',
  unavailable: 'We could not confirm whether your changes were saved. Saving again is safe.',
  'not-found': 'This activity no longer exists. Nothing was saved.',
}

/** Explains why nothing was saved. The draft stays in the form. */
function SaveFailure({ failure, viewerId, editing }: { failure: SaveLogFailure; viewerId: string; editing: ImmersionLog | null }) {
  return (
    <div role="alert" className="mx-record-inset mt-4">
      <p>{(editing && editFailureMessages[failure]) ?? failureMessages[failure]}</p>
      {editing ? <EditFailureAction failure={failure} /> : <FailureAction failure={failure} viewerId={viewerId} />}
    </div>
  )
}

function EditFailureAction({ failure }: { failure: SaveLogFailure }) {
  const loginUrl = useLoginUrl()
  return failure === 'signed-out'
    ? <a className="text-link hover:text-link-hover" href={loginUrl} target="_blank" rel="noopener noreferrer">Log in in a new tab</a>
    : null
}

/** The way forward after a failure, where there is one. */
function FailureAction({ failure, viewerId }: { failure: SaveLogFailure; viewerId: string }) {
  const loginUrl = useLoginUrl()
  const links = useLinks()

  switch (failure) {
    case 'switched':
      return <a className="text-link hover:text-link-hover" href="/logs/new">Start a new activity for this account</a>
    case 'signed-out':
      return <a className="text-link hover:text-link-hover" href={loginUrl} target="_blank" rel="noopener noreferrer">Log in in a new tab</a>
    case 'unavailable':
    case 'already-saved':
      return (
        <a
          className="text-link hover:text-link-hover"
          href={links.profileUpdates(viewerId)}
          target="_blank"
          rel="noopener noreferrer"
        >
          Check your activity
        </a>
      )
    default:
      return null
  }
}
