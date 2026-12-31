import { useQuery } from '@tanstack/react-query'
import { Link, useHydrated, useNavigate } from '@tanstack/react-router'
import { Button, cn, formFooter, type Option, type OptionGroup, PageHeader, Surface, usePaperForm, useStore, withPaperForm } from 'paper-ui'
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
  usesDuration,
  type LogDraft,
} from '../lib/log-draft'
import { scoreFormat } from '../lib/format'
import { adoptStoredChoices, readLastLogged } from '../lib/log-preferences'
import { useDebouncedValue } from '../lib/debounced-value'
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
import { logBackLink } from './log-text'
import { TagsSidebar, maxTags } from './TagsSidebar'
/** A new activity, or a change to a saved one, whose activity and contest submissions stay fixed. */
export type LogFormTarget = { kind: 'new'; amount?: number } | { kind: 'edit'; log: ImmersionLog }

export function LogForm({ options, viewerId, target }: { options: LogOptions; viewerId: string; target: LogFormTarget }) {
  const hydrated = useHydrated()
  const navigate = useNavigate()
  const saveLog = useSaveLog()
  const updateLog = useUpdateLog()
  const [failure, setFailure] = useState<SaveLogFailure | null>(null)
  // One key for as long as this draft is on screen, made by its first save, so saving it again returns the log that
  // save made. A saved draft leaves the form, and the next form makes its own key.
  const draftKey = useRef<string>(undefined)
  const schema = useMemo(() => logDraftSchema(options), [options])
  // The hydrating render must match the server's; later ones read the browser, which cached options can predate.
  const [defaultValues] = useState(() => target.kind === 'edit'
    ? draftFromLog(options, target.log)
    : firstDraft(options, target.amount, hydrated ? readLastLogged() : options.lastLogged))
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
      const { id } = result.data
      // Contests are chosen in a separate step after saving.
      return options.registrations.length
        ? navigate({ to: '/logs/$logId/contests', params: { logId: id }, search: { preselect: 1 }, replace: true })
        : navigate({ to: '/logs/$logId', params: { logId: id }, replace: true })
    },
  })
  useAdoptedChoices(form, options, target)
  const pending = useStore(form.store, state => state.isSubmitting)
  const languageCode = useStore(form.store, state => state.values.languageCode)
  const activityId = useStore(form.store, state => state.values.activityId)
  const timed = isTimed(options, activityId)
  // Text in the time field that is not a number yet gives the form no value. A browser can drop badInput on blur.
  const unfinishedTime = useRef(false)
  const [timeRestarts, setTimeRestarts] = useState(0)
  // After an activity change, a time field with nothing to keep starts over; a kept time also keeps its error.
  const restartTime = (cleared: boolean) => {
    if (!cleared && (unfinishedTime.current || !Number.isNaN(form.getFieldValue('minutes')))) return
    unfinishedTime.current = false
    setTimeRestarts(count => count + 1)
  }

  const units = unitsFor(options, languageCode, activityId).map(unit => ({ value: unit.unit_key, label: unit.name }))
  const disabled = !hydrated || pending
  const editing = target.kind === 'edit' ? target.log : null

  return (
    // The title and form are centred as one block; from `lg` up it is as wide as the form and the sidebar beside it.
    <div className="mx-auto max-w-panel lg:w-fit lg:max-w-none">
      {editing ? (
        <PageHeader
          title="Edit log"
          lead={`${editing.language.name} · ${editing.activity.name}`}
          backLink={logBackLink(editing)}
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
                <ChoiceFields
                  form={form}
                  options={options}
                  showLanguage={!editing || languageEditable(editing)}
                  showActivity={!editing}
                  onActivityChange={restartTime}
                />
                {timed ? null : <AmountField key={`amount-${activityId}`} form={form} units={units} />}
                <TimeField key={`time-${timeRestarts}`} form={form} timed={timed} unfinished={unfinishedTime} />
                <form.AppField name="description">
                  {field => <field.TextArea label="Description (optional)" placeholder="e.g. One Piece volume 45" rows={4} />}
                </form.AppField>
                <TagsField form={form} viewerId={viewerId} />
                <div className="empty:hidden lg:hidden">
                  <TagsSidebar form={form} activityId={activityId} disabled={disabled} compact />
                </div>
              </fieldset>
              {failure !== null ? <SaveFailure failure={failure} viewerId={viewerId} editing={editing} /> : null}
              <div className={cn(formFooter().root(), 'mx-record-inset mt-0 pb-record-inset')}>
                <div className={formFooter().actions()}>
                  <Button type="submit" disabled={disabled} loading={pending} loadingLabel="Saving">
                    {editing ? 'Save' : 'Log activity'}
                  </Button>
                  {editing
                    ? <Link className="inline-flex items-center text-link hover:text-link-hover pointer-coarse:min-h-target" to="/logs/$logId" params={{ logId: editing.id }} activeOptions={{ exact: true }}>Cancel</Link>
                    : <Link className="inline-flex items-center text-link hover:text-link-hover pointer-coarse:min-h-target" to="/">Cancel</Link>}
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
 * Starts a new draft from choices remembered before the cookie existed, once per browser: they move into the cookie,
 * which the next draft's first render already reads.
 */
function useAdoptedChoices(form: { reset: (values: LogDraft, options: { keepDefaultValues: true }) => void }, options: LogOptions, target: LogFormTarget) {
  // oxlint-disable-next-line paper/no-effect -- The server can't see browser storage, so it is read after hydration.
  useEffect(() => {
    if (target.kind !== 'new') return
    const last = adoptStoredChoices()
    if (last) form.reset(firstDraft(options, target.amount, last), { keepDefaultValues: true })
  }, [form, options, target])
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

/** The time spent, which timed activities require. */
const TimeField = withPaperForm({
  defaultValues: {} as LogDraft,
  props: { timed: false, unfinished: { current: false } },
  render: function TimeField({ form, timed, unfinished }) {
    const timeRequired = useStore(form.store, state => usesDuration(state.values, timed))
    return (
      <form.AppField
        name="minutes"
        validators={{ onSubmit: ({ value }) => Number.isNaN(value) && unfinished.current ? 'Enter minutes.' : undefined }}
      >
        {field => (
          <field.Input
            label={timeRequired ? 'Time spent (minutes)' : 'Time spent (minutes, optional)'}
            required={timeRequired}
            type="number"
            inputMode="decimal"
            onInput={({ currentTarget }) => {
              unfinished.current = currentTarget.validity.badInput
              // Clearing an invalid number leaves the DOM value at "", so React skips onChange.
              if (currentTarget.value === '' && !unfinished.current && field.state.meta.errorMap.onSubmit) {
                void field.validate('change')
              }
            }}
            step="any"
            min={0}
          />
        )}
      </form.AppField>
    )
  },
})

/** An amount in one of the activity's units. */
const AmountField = withPaperForm({
  defaultValues: {} as LogDraft,
  props: { units: [] as Option[] },
  render: function AmountField({ form, units }) {
    const amountOptional = useStore(form.store, state => state.values.amountOptional)
    const invalidAmount = useRef(false)
    // The amount field must be the innermost, because AmountWithUnit binds the field it is rendered in.
    return (
      <form.AppField name="unitKey">
        {unitField => (
          <form.AppField
            name="amount"
            validators={{ onSubmit: ({ value }) => amountOptional && Number.isNaN(value) && invalidAmount.current ? 'Enter an amount.' : undefined }}
          >
            {field => (
              <field.AmountWithUnit
                label={amountOptional ? 'Amount (optional)' : 'Amount'}
                required={!amountOptional}
                onInput={({ currentTarget }) => {
                  invalidAmount.current = currentTarget.validity.badInput
                  if (currentTarget.value === '' && !invalidAmount.current && field.state.meta.errorMap.onSubmit) {
                    void field.validate('change')
                  }
                }}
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
    )
  },
})

/**
 * The log's language and activity, each when it may change. A language change keeps the unit when the new language
 * offers it; otherwise, and after an activity change, the first unit is selected again.
 */
const ChoiceFields = withPaperForm({
  defaultValues: {} as LogDraft,
  props: { options: {} as LogOptions, showLanguage: true, showActivity: true, onActivityChange: (() => {}) as (timeCleared: boolean) => void },
  render: function ChoiceFields({ form, options, showLanguage, showActivity, onActivityChange }) {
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
              // An optional time stays, as it would be lost unnoticed; a required one is asked for again.
              const timeCleared = usesDuration(form.state.values, isTimed(options, value))
              if (timeCleared) form.setFieldValue('minutes', Number.NaN)
              onActivityChange(timeCleared)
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
    const { data, isPending } = useQuery(scorePreviewQuery(settled === undefined ? undefined : JSON.parse(settled)))

    // Keep the displayed estimate between valid drafts, but forget it as soon as the draft is incomplete.
    const [previous, setPrevious] = useState<number>()
    const pending = input !== settled || isPending
    const current = data?.ok ? data.data.platform.score : undefined
    const score = input === undefined ? undefined : pending ? previous : current
    if (score !== previous) setPrevious(score)

    return (
      <p className="m-0 tabular-nums max-sm:basis-full" aria-live="polite" aria-atomic="true">
        Estimated score: <strong className="inline-block min-w-measure-label-sm data-pending:text-muted" data-pending={score === undefined ? '' : undefined}>{score === undefined ? '—' : score ? scoreFormat.format(score) : 'N/A'}</strong>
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
    'Couldn’t reach the account service. Nothing was saved. Try again in a bit.',
  switched:
    'You’re now signed in as a different account. Nothing was saved.',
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
const editFailureMessages: Record<SaveLogFailure, string> = {
  ...failureMessages,
  invalid: 'Your changes were not saved. Check the amount and unit, then try again.',
  forbidden: 'Your account cannot change this activity. Your entries are kept here.',
  unavailable: 'We could not confirm whether your changes were saved. Saving again is safe.',
  'not-found': 'This activity no longer exists. Nothing was saved.',
}

/** Explains why nothing was saved. The draft stays in the form. */
function SaveFailure({ failure, viewerId, editing }: { failure: SaveLogFailure; viewerId: string; editing: ImmersionLog | null }) {
  const messages = editing ? editFailureMessages : failureMessages
  const reason = Object.hasOwn(messages, failure) ? failure : 'unavailable'
  return (
    <div role="alert" className="mx-record-inset mt-4">
      <p>{messages[reason]}</p>
      {editing ? <EditFailureAction failure={reason} /> : <FailureAction failure={reason} viewerId={viewerId} />}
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

  switch (failure) { // incomplete-switches: FailureAction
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
